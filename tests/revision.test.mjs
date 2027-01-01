import test from 'node:test'
import assert from 'node:assert/strict'
import {fact,defaults,transcript,projection,parseDraft,accepted,uid,material,collect,requestFor} from '../memory.js'
import {directory,linkFact,normalPerson,combine,exclusions,isPerson} from '../people.js'
import {planAudit,parseAudit,prepareAudit,undoAudit} from '../audit.js'
import {MemoryDB} from '../server/index.mjs'

const chat=['Варя встретила Олега.','Олег работает в школе.','Варя знает об этом.','Олег перешёл в театр.','Новая сцена.'].map((mes,i)=>({name:'Лев',send_date:i,mes}))
const lines=transcript(chat)
const cfg={...defaults,keep:0}
const person=(subject='Олег',aliases=['Олежек'])=>normalPerson({...fact(),subject,aliases,text:'Учитель'})
const old=()=>({...fact(),text:'Олег работает в школе.',subject:'Олег',property:'работа',sources:[lines[1].id]})
const snapshot=(rows,rev=1,id=uid())=>({id,rev,rows,state:projection(rows,lines),config:cfg,lines})
const change={op:'replace',target:1,why:'Перешёл',text:'Олег работает в театре.',line:3,quote:'перешёл в театр'}
const parse=(doc,...changes)=>{
  const plan=planAudit(doc)
  return parseAudit(JSON.stringify({changes}),plan,plan.pages[0])
}
const run=(doc,...changes)=>prepareAudit(doc,parse(doc,...changes).out.map(c=>({...c,accept:true})))

test('one summary call, zero facts, local exclusions and deliberate profile opt-in',async()=>{
  const dir=directory([person()])
  const ctx={name1:'Лев',name2:'Анна',characterId:0,characters:[{data:{description:'Костя и Майя',character_book:{entries:[{keys:['Лена']}]}}}]}
  const blocked=await exclusions(ctx,cfg,dir)
  for(const name of ['Лев','Анна','Олежек','Майя','Лена']) assert.ok(blocked(name))
  const response=JSON.stringify({episode:'Встреча',facts:[],people:['Олег','Варя','Лев','Майя','Варя','Никита'].map(name=>({name}))})
  const draft=parseDraft(response,lines,[],cfg,dir,blocked)
  assert.equal(draft.people.length,1)
  assert.equal(accepted(draft).length,1)
  draft.people[0].action='ignore'
  assert.equal(accepted(draft)[1].ignored,true)
  draft.people[0].action='add'
  const saved=accepted(draft)
  assert.equal(saved[1].first,0)
  assert.equal(saved[1].subject,'Варя')
  assert.equal(parseDraft(response,lines,[],{...cfg,detect:false}).people.length,0)
  assert.ok(!requestFor(lines,[],cfg,'Лев').prompt.includes('Майя'))
})
test('old facts link by name, id survives rename and merging, knowledge respects aliases',()=>{
  const a=person(),b=person('Женя',['Женечка'])
  const r=linkFact({...old(),known:[{name:'Олежек',mode:'confirmed'}]},directory([a,b]))
  assert.deepEqual(r.people,[a.id])
  assert.equal(r.known[0].personId,a.id)
  assert.throws(()=>normalPerson(person('ОЛЕГ',[]),[a]))
  const joined=normalPerson(combine(b,a))
  const state=projection([joined,r],lines)
  assert.deepEqual(state.dir.links(r),[b.id])
  assert.ok(material(state,lines,'Женя',cfg).some(x=>x.id===r.id))
  assert.ok(!material(state,lines,'Варя',cfg).some(x=>x.id===r.id))
})
test('review validates references and quote, refuses conflicts and bad JSON',()=>{
  const doc=snapshot([old()])
  for(const patch of [{target:99},{op:'erase'},{line:0},{quote:'выдумка'},{why:''},{op:'merge',other:1}])
    assert.equal(parse(doc,{...change,...patch}).skipped,1)
  assert.throws(()=>run(doc,change,change))
  assert.throws(()=>parseAudit('no',{},{}))
  assert.throws(()=>prepareAudit(doc,parse(doc,change).out))
  assert.equal(doc.state.active.length,1)
})
test('real SQLite 0.2 snapshot, one atomic revision, historical lookup, undo and fork isolation',async t=>{
  const db=new MemoryDB(':memory:'),id=uid()
  t.after(()=>db.close())
  const r=old()
  db.commit(id,0,[r])
  const doc=snapshot(db.read(id).rows,1,id)
  const rows=run(doc,change)
  assert.equal(rows[0].slot,r.id)
  assert.equal(rows[0].since,lines[3].id)
  db.commit(id,1,rows)
  const current=snapshot(db.read(id).rows,2,id)
  assert.equal(current.state.active[0].text,change.text)
  const pool=material(current.state,lines,'Лев',cfg,true)
  const search=query=>collect({pool,state:current.state,lines,cfg,query,count:s=>s.length})
  assert.doesNotMatch((await search('Олег школа')).content,/в школе/)
  assert.match((await search('Где раньше работал Олег')).content,/В прошлом/)
  assert.deepEqual(undoAudit({...current,id:uid()}),[])
  assert.deepEqual(undoAudit({...current,rev:3}),[])
  db.commit(id,2,undoAudit(current))
  assert.deepEqual(snapshot(db.read(id).rows).state.active,[r])
})
test('wrong does not surface through episode, raw message or historical search, undo restores exactly',()=>{
  const rows=accepted(parseDraft(JSON.stringify({episode:'В школе',facts:[{text:'Работает в школе',lines:[1]}]}),lines,[],cfg))
  const doc=snapshot(rows)
  const [wrong]=run(doc,{...change,op:'wrong'})
  const current=snapshot([rows[0],wrong],2,doc.id)
  assert.deepEqual(material(current.state,lines,'Лев',cfg,true),[])
  assert.deepEqual(undoAudit(current),[rows[1]])
})
test('fact merge preserves both links, ignores incompatible permissions and can be undone',()=>{
  const a=old(),b=old(),merge={op:'merge',target:1,other:2,text:'Олег в школе',why:'Дубль'}
  const doc=snapshot([a,b])
  const [result]=run(doc,merge)
  assert.equal(snapshot([a,b,result]).state.ended.size,2)
  assert.equal(parse(snapshot([a,{...b,known:[]}]),merge).skipped,1)
})
test('audit merges NPCs without orphaning facts and restores both records',()=>{
  const a=person(),b=person('Георгий',['Гоша']),doc=snapshot([a,b])
  const rows=run(doc,{op:'join',target:1,other:2,why:'Два имени'})
  assert.equal(rows.length,2)
  const current=snapshot(rows,2,doc.id)
  assert.equal(current.state.dir.visible.length,1)
  assert.equal(current.state.dir.resolve('Олег'),current.state.dir.resolve('Гоша'))
  assert.deepEqual(new Set(undoAudit(current).map(r=>r.id)),new Set([a.id,b.id]))
})
test('restricted facts keep access and the time of each knowledge change',()=>{
  const r={...old(),known:[{name:'Лев',mode:'heard'}]}
  const [next]=run(snapshot([r]),{...change,op:'reveal',known:[...r.known,{name:'Варя',mode:'confirmed'}]})
  assert.equal(next.known[0].since,lines[1].id)
  assert.equal(next.known[1].since,lines[3].id)
  assert.equal(next.text,r.text)
  assert.equal(isPerson(next),false)
})
test('later facts cannot be retired on older evidence, unknown NPCs require exact names',()=>{
  const doc=snapshot([old()])
  assert.equal(parse(doc,{...change,line:0,quote:'Варя'}).skipped,1)
  const npc={op:'npc',target:0,name:'Варя',line:0,quote:'Варя',why:'Важная роль',text:'Знакомая'}
  assert.equal(run(doc,npc)[0].subject,'Варя')
  assert.equal(parse(doc,{...npc,name:'Таня'}).skipped,1)
  const plan=planAudit(doc,16000,()=>true)
  assert.equal(parseAudit(JSON.stringify({changes:[npc]}),plan,plan.pages[0]).skipped,1)
})

test('a later restricted discovery never exposes the episode to an uninformed character',()=>{
  const doc=snapshot(accepted(parseDraft(JSON.stringify({episode:'Тайна',facts:[]}),lines,[],cfg)))
  const [record]=run(doc,{...change,op:'add',target:0,known:[{name:'Варя',mode:'confirmed'}]})
  const current=snapshot([...doc.rows,record])
  assert.deepEqual(material(current.state,lines,'Лев',cfg,true),[])
})

test('large audit covers every message and fact in bounded pages without sending disabled rows',()=>{
  const rows=Array.from({length:45},()=>({...old(),text:'Олег '.repeat(65)}))
  rows.push({...old(),off:true,text:'Отключено'})
  const doc=snapshot(rows)
  const plan=planAudit(doc,6000)
  assert.ok(plan.pages.length>1)
  assert.equal(plan.rows.length,45)
  assert.equal(new Set(plan.pages.flatMap(p=>[...p.ids])).size,45)
  assert.equal(new Set(plan.pages.flatMap(p=>p.messages.map(m=>m.no))).size,lines.length)
  for(const p of plan.pages){
    assert.ok(!p.prompt.includes('Отключено'))
    assert.ok(p.prompt.length+p.systemPrompt.length<6200)
    assert.ok(Array.isArray(JSON.parse(p.prompt)))
  }
})
