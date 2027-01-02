// Stored as a specialised fact so existing SQLite installations can read the same snapshots.
export const isPerson=r=>r.kind==='person'&&r.type==='fact'
export const clean=s=>typeof s==='string'?s.trim().replace(/\s+/g,' '):''
export const key=s=>clean(s).toLowerCase().replaceAll('ё','е')
export const names=r=>[r.subject,...(r.aliases||[])].filter(Boolean)
const unique=list=>[...new Map(list.map(n=>[key(n),clean(n)]).filter(([k])=>k)).values()]
const words=t=>' '+key(t).replace(/[^\p{L}\d]+/gu,' ')+' '
const mentions=(text,name)=>key(name).length>1&&text.includes(words(name))

export function directory(records){
  const people=records.filter(isPerson), lookup=new Map()
  for(const p of people) for(const n of names(p)){
    const k=key(n)
    lookup.set(k,lookup.has(k)&&lookup.get(k)!==p?null:p)
  }
  const find=name=>lookup.get(key(name))
  const visible=people.filter(p=>!p.ignored)
  const byId=new Map()
  for(const p of visible) for(const id of [p.id,...(p.absorbed||[])]) byId.set(id,p)
  function resolve(name,id){
    const p=id?byId.get(id):find(name)
    return p&&!p.ignored?p:undefined
  }
  function about(r){
    const text=words([r.subject,r.text].join(' '))
    const ids=new Set()
    for(const p of visible) if(names(p).some(n=>find(n)===p&&mentions(text,n))) ids.add(p.id)
    return [...ids]
  }
  function links(r){
    const ids=new Set([...(r.people||[]).map(id=>byId.get(id)?.id).filter(Boolean),...about(r)])
    for(const k of r.known||[]){
      const p=resolve(k.name,k.personId)
      if(p) ids.add(p.id)
    }
    return [...ids]
  }
  return {people,visible,find,byId,about,links,resolve}
}

export function linkFact(row,dir){
  if(row.type!=='fact'||isPerson(row)) return row
  const r={...row,people:dir.links(row)}
  if(r.known) r.known=r.known.map(k=>({...k,personId:dir.resolve(k.name,k.personId)?.id??k.personId}))
  return r
}

export function normalPerson(input,existing=[]){
  const subject=clean(input.subject)
  const aliases=unique(input.aliases||[]).filter(n=>key(n)!==key(subject))
  if(!subject||[subject,...aliases].some(n=>n.length>120)||aliases.length>24)
    throw Error('Укажите имя и до 24 псевдонимов, каждое до 120 символов.')
  const used=new Set(existing.filter(p=>p.id!==input.id).flatMap(names).map(key))
  const clash=[subject,...aliases].find(n=>used.has(key(n)))
  if(clash) throw Error('Имя «'+clash+'» уже есть в справочнике. Объедините персонажей или уточните имя.')
  return {...input,type:'fact',kind:'person',subject,aliases,text:clean(input.text).slice(0,600)||subject}
}

export function combine(a,b){
  if(!isPerson(a)||!isPerson(b)||a.id===b.id) throw Error('Выберите двух разных персонажей.')
  const first=[a,b].filter(p=>p.first!=null).sort((x,y)=>x.first-y.first)[0]
  return {...a,aliases:unique([...a.aliases,...names(b)]),absorbed:[...(a.absorbed||[]),b.id,...(b.absorbed||[])],
    first:first?.first,firstId:first?.firstId}
}

// Compare locally. No lore, card descriptions or ignored name list go to the analyser.
export async function exclusions(ctx,cfg,dir){
  const card=ctx.characters?.[ctx.characterId]
  const blocked=new Set([...dir.people.flatMap(names),ctx.name1,ctx.name2,card?.name].map(key))
  let body=''
  if(cfg.detect&&cfg.checkBooks){
    body=words([card?.description,card?.data?.description,card?.data?.scenario,card?.data?.personality,ctx.powerUserSettings?.persona_description].join(' '))
    const add=e=>{
      if(!e||e.disable||e.enabled===false) return
      const keys=e.key||e.keys
      for(const value of [e.comment,...(Array.isArray(keys)?keys:[])]) if(key(value)) blocked.add(key(value))
    }
    for(const e of Object.values(card?.data?.character_book?.entries||{})) add(e)
    try{
      const {getSortedEntries}=await import('/scripts/world-info.js')
      for(const e of await getSortedEntries()) add(e)
    }catch{ /* Older clients may only expose embedded books. */ }
  }
  return n=>blocked.has(key(n))||mentions(body,n)
}

export function proposals(list,lines,blocked,create){
  const out=[],seen=new Set()
  for(const item of Array.isArray(list)?list:[]){
    const subject=clean(item?.name)
    if(!subject||subject.length>120||blocked(subject)||seen.has(key(subject))) continue
    const aliases=unique(Array.isArray(item.aliases)?item.aliases:[]).filter(n=>n.length<=120).slice(0,12)
    if(aliases.some(n=>blocked(n)||seen.has(key(n)))) continue
    const first=lines.find(l=>[subject,...aliases].some(n=>mentions(words(l.name+' '+l.text),n)))
    if(!first) continue
    const row=normalPerson({...create(),subject,aliases,text:item.description,first:first.no,firstId:first.id,sources:[first.id]})
    for(const name of names(row)) seen.add(key(name))
    out.push({row,action:'skip'})
    if(out.length>=8) break
  }
  return out
}

export function acceptPeople(draft){
  const existing=[...(draft.directory?.people||[])],result=new Map()
  for(const {row,action} of draft.people||[]){
    if(action==='skip') continue
    let next={...row}
    if(action==='ignore') next={...next,ignored:true,text:next.subject,sources:[]}
    else if(action!=='add'){
      const to=existing.find(p=>p.id===action)
      if(!to) throw Error('Персонаж для объединения не найден.')
      next=combine(to,next)
    }
    next=normalPerson(next,existing)
    const at=existing.findIndex(p=>p.id===next.id)
    if(at===-1) existing.push(next)
    else existing[at]=next
    result.set(next.id,next)
  }
  const dir=directory(existing)
  return {rows:[...result.values()],dir}
}
