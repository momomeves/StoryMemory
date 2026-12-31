import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { mkdirSync, chmodSync } from 'node:fs'

export const info={id:'storymemory',name:'StoryMemory',description:'Local story memories for individual chats'}
const pools=new Map()
const validID=s=>typeof s==='string' && /^[a-f0-9]{32}$/.test(s)
class BadRequest extends Error {}
function requireValue(value){ if(!value) throw new BadRequest() }

function validate(row) {
  requireValue(validID(row?.id) && ['episode','fact'].includes(row.type))
  requireValue(typeof row.text==='string' && row.text.trim() && row.text.length<=8000)
  requireValue(Number.isSafeInteger(row.time) && row.time>=0)
  requireValue(Array.isArray(row.sources) && row.sources.length<=500 && row.sources.every(validID))
  requireValue(!row.batch || validID(row.batch))
  requireValue(!row.target || (validID(row.target) && row.target!==row.id))
  requireValue(!row.known || (Array.isArray(row.known) && row.known.length<=64 &&
    row.known.every(k=>typeof k?.name==='string' && k.name.length<=120 && typeof k.mode==='string')))
  for(const key of ['subject','property','kind','op','quote']) {
    if(row[key]!=null) requireValue(typeof row[key]==='string' && row[key].length<=1000)
  }
  requireValue(JSON.stringify(row).length<50000)
}

// Writes are versioned so a new branch can start from its own historical snapshot.
export class MemoryDB {
  constructor(file) {
    const db=this.db=new DatabaseSync(file)
    db.exec('PRAGMA busy_timeout=3500; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;')
    db.exec('CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY, rev INTEGER NOT NULL);'+
      'CREATE TABLE IF NOT EXISTS records(chat TEXT REFERENCES chats(id) ON DELETE CASCADE,'+
      'id TEXT, rev INTEGER, kind TEXT, subject TEXT, property TEXT, data TEXT NOT NULL, PRIMARY KEY(chat,id,rev));'+
      'CREATE INDEX IF NOT EXISTS properties ON records(chat,subject,property);'+
      'CREATE INDEX IF NOT EXISTS history ON records(chat,rev);')
    this.snapshot=db.prepare('SELECT data FROM records r WHERE chat=? AND rev=('+
      'SELECT max(rev) FROM records WHERE chat=r.chat AND id=r.id AND rev<=?) ORDER BY rev,rowid')
    this.head=db.prepare('SELECT rev FROM chats WHERE id=?')
    this.put=db.prepare('INSERT INTO records VALUES (?,?,?,?,?,?,?)')
  }
  add(chat,rev,row) {
    this.put.run(chat,row.id,rev,row.kind||row.type,row.subject||'',row.property||'',JSON.stringify(row))
  }
  read(id,fork) {
    requireValue(validID(id))
    const current=this.head.get(id)
    if(!current && fork && fork.id!==id) {
      requireValue(validID(fork.id) && Number.isSafeInteger(fork.rev) && fork.rev>0)
      requireValue((this.head.get(fork.id)?.rev||0)>=fork.rev)
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.db.prepare('INSERT INTO chats VALUES(?,1)').run(id)
        for(const row of this.snapshot.all(fork.id,fork.rev)) this.add(id,1,JSON.parse(row.data))
        this.db.exec('COMMIT')
      } catch(err){ this.db.exec('ROLLBACK');throw err }
    }
    const rev=this.head.get(id)?.rev||0
    return {rev,rows:this.snapshot.all(id,rev).map(r=>JSON.parse(r.data))}
  }
  // Large resets are built from this chat's snapshot, never from a client-supplied list.
  reset(id,rev,undo){
    const snapshot=this.read(id)
    if(snapshot.rev!==rev) return {error:'conflict'}
    const rows=snapshot.rows.filter(r=>!r.deleted)
    if(undo){
      requireValue(!rows.length)
      for(const row of snapshot.rows){
        if(row.deleted&&row.clearedBy===id+'-'+rev){
          const {deleted,clearedBy,...rest}=row
          rows.push(rest)
        }
      }
    }else{
      for(const row of rows) Object.assign(row,{deleted:true,clearedBy:id+'-'+(rev+1)})
    }
    return this.commit(id,rev,rows,true)
  }
  commit(id,rev,rows,internal=false) {
    requireValue(validID(id) && Number.isSafeInteger(rev) && rev>=0)
    requireValue(Array.isArray(rows) && rows.length>0 && (internal||rows.length<=256))
    requireValue(new Set(rows.map(r=>r?.id)).size===rows.length)
    for(const row of rows) validate(row)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      if((this.head.get(id)?.rev||0)!==rev) {
        this.db.exec('ROLLBACK')
        return {error:'conflict'}
      }
      this.db.prepare('INSERT INTO chats VALUES(?,?) ON CONFLICT(id) DO UPDATE SET rev=excluded.rev').run(id,rev+1)
      for(const row of rows) this.add(id,rev+1,row)
      this.db.exec('COMMIT')
    } catch(err){ this.db.exec('ROLLBACK');throw err }
    return {rev:rev+1}
  }
  close(){ this.db.close() }
}

function database(root) {
  if(!pools.has(root)) {
    const dir=join(root,'.storymemory')
    mkdirSync(dir,{recursive:true,mode:0o700})
    if(process.platform!=='win32') chmodSync(dir,0o700)
    const file=join(dir,'memory.sqlite')
    const db=new MemoryDB(file)
    if(process.platform!=='win32') chmodSync(file,0o600)
    pools.set(root,db)
  }
  return pools.get(root)
}

export function init(router) {
  if(globalThis.COMMAND_LINE_ARGS?.disableCsrf) throw Error('StoryMemory requires CSRF protection')
  router.post('/:action',(req,res)=>{
    res.set('Cache-Control','no-store')
    const root=req.user?.directories?.root
    if(!root || !req.headers.host || req.headers['x-storymemory']!=='1' || !req.is('application/json') ||
      req.headers.origin!==(req.socket.encrypted?'https://':'http://')+req.headers.host)
      return res.status(403).json({error:'origin'})
    try {
      if(req.params.action==='status') return res.json({version:'0.2.0',bulkReset:true})
      const {id,fork,rev,rows}=req.body||{}
      if(req.params.action==='read') return res.json(database(root).read(id,fork))
      if(['clear','restore'].includes(req.params.action)){
        const result=database(root).reset(id,rev,req.params.action==='restore')
        return res.status(result.error?409:200).json(result)
      }
      if(req.params.action==='commit') {
        const result=database(root).commit(id,rev,rows)
        return res.status(result.error?409:200).json(result)
      }
      return res.sendStatus(404)
    } catch(err){
      const bad=err instanceof BadRequest
      return res.status(bad?400:500).json({error:bad?'invalid':'storage'})
    }
  })
}
export function exit() {
  for(const db of pools.values()) db.close()
  pools.clear()
}
