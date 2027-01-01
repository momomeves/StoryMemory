import test from 'node:test'
import assert from 'node:assert/strict'
import { MemoryDB } from '../server/index.mjs'
import { defaults,stamp,uid,transcript,projection,rangeFor,previous,parseDraft,accepted,material,archived,collect,fact,requestFor } from '../memory.js'
import { provider,permitted,queryVectors,sync } from '../vectors.js'

const chat=Array.from({length:11},(_,no)=>({name:'Лена',send_date:no,mes:no===9?'Я вернула книгу':('Реплика '+no),is_system:no===3,pinned:no===2}))
const lines=transcript(chat)
const cfg={...defaults,keep:1}
const selected=rangeFor('1-8',lines,projection([],lines))
const sample=()=>parseDraft(JSON.stringify({episode:'Разговор в саду',facts:[
  {text:'Лена обещала вернуть книгу',kind:'promise',lines:[1]},
  {text:'Рост Лены 170 см',kind:'property',subject:'Лена',property:'рост',lines:[4]},
]}),selected,[],cfg)
const changes=()=>({episode:'Возвращение книги',facts:[{text:'Лена вернула книгу',kind:'event',target:1,op:'fulfilled',quote:'вернула книгу',lines:[9]}]})

test('real message numbers, new messages, overlap and invalid ranges',()=>{
  const state=projection(accepted(sample()),lines)
  assert.deepEqual(selected.map(l=>l.no),[1,2,4,5,6,7,8])
  assert.deepEqual(rangeFor('',lines,state).map(l=>l.no),[9,10])
  for(const s of ['1-4','6-2','-4','1-42','4']) assert.throws(()=>rangeFor(s,lines,state))
  assert.deepEqual(lines.filter(l=>archived(state,lines,cfg).has(l.id)).map(l=>l.no),[1,4,5,6,7])
})
test('an edit or swipe invalidates a digest, reverting restores it',()=>{
  const rows=accepted(sample())
  for(const edit of [{mes:'правка'},{swipe_id:1},{is_system:true}]){
    const changed=structuredClone(chat)
    Object.assign(changed[4],edit)
    const current=projection(rows,transcript(changed))
    assert.equal(current.live.length,0)
    assert.equal(current.covered.size,0)
  }
  assert.equal(projection(rows,lines).live.length,3)
})
test('only an explicitly accepted change with a real citation retires a fact',()=>{
  const rows=accepted(sample()),state=projection(rows,lines),next=rangeFor('',lines,state)
  const prior=previous(state,next)
  assert.equal(prior[0].kind,'promise')
  const bad=changes()
  bad.facts[0].quote='не было такого'
  assert.equal(parseDraft(JSON.stringify(bad),next,prior,cfg).facts[0].proposal,undefined)
  const draft=parseDraft(JSON.stringify(changes()),next,prior,{...cfg,preselect:false})
  assert.equal(projection([...rows,...accepted(draft)],lines).ended.size,0)
  draft.facts[0].proposal.accept=true
  const saved=[...rows,...accepted(draft)]
  const updated=projection(saved,lines)
  assert.ok(updated.ended.has(prior[0].id))
  assert.ok(!material(updated,lines,'Лена',cfg).some(r=>r.id===rows[0].id))
  assert.equal(projection(saved,lines.slice(0,-1)).ended.size,0)
  draft.facts.push(structuredClone(draft.facts[0]))
  assert.throws(()=>accepted(draft))
})
test('restricted, retracted and removed facts cannot surface via their episode or archive',()=>{
  for(const patch of [{known:[]},{known:[{name:'Лена',mode:'not_known'}]},{deleted:true},{off:true},{past:true}]){
    const rows=accepted(sample())
    Object.assign(rows[1],patch)
    const pool=material(projection(rows,lines),lines,'Лена',cfg)
    assert.deepEqual(pool.map(r=>r.id),[rows[2].id])
  }
  const rows=accepted(sample())
  rows[1].known=[{name:'Лена',mode:'suspected'}]
  assert.equal(material(projection(rows,lines),lines,'Лена',cfg)[0].prefix,'Подозревает')
  rows[0].off=true
  assert.equal(projection(rows,lines).active.length,0)
})
test('one memory budget includes header, optional episode, pinned facts and vectors',async()=>{
  const rows=accepted(sample())
  const state=projection(rows,lines)
  const pool=material(state,lines,'Лена',cfg)
  const choose=(query,over={},hits=[])=>collect({query,state,lines,pool,cfg:{...cfg,...over},count:s=>s.length,hits})
  assert.equal((await choose('океан')).content,'')
  assert.match((await choose('океан',{last:true})).content,/саду/)
  assert.match((await choose('океан',{},[rows[1].id])).content,/книгу/)
  pool.push({...fact(),pin:true,group:uid(),text:'д'.repeat(250)})
  const result=await choose('Лена рост',{budget:160})
  assert.ok(result.tokens<=160)
  assert.equal(result.tokens,result.content.length)
  assert.equal(result.selected[0].reason,'точное свойство')
  assert.match(result.content,/170/)
  assert.ok(result.skipped>0)
})
test('bad JSON fails, prior facts are bounded, chat macros stay inert',()=>{
  assert.throws(()=>parseDraft('text',lines,[],defaults))
  const prior=previous(projection(Array.from({length:14},()=>({...fact(),text:'Лена '.repeat(38)})),lines),selected)
  assert.ok(prior.length<=6&&prior.reduce((a,r)=>a+r.text.length,0)<=1000)
  const req=requestFor([{text:'{{user}}',no:2,name:'Лена'}],prior,cfg,'Кира')
  assert.ok(!JSON.parse(req.prompt).messages[0].text.includes('{{'))
})
test('SQLite rejects stale writes and bad rows, forks use the historical revision, profiles are separate',t=>{
  const db=new MemoryDB(':memory:'),other=new MemoryDB(':memory:')
  t.after(()=>{db.close();other.close()})
  const id=uid(),branch=uid(),rows=accepted(sample())
  assert.deepEqual(db.commit(id,0,rows),{rev:1})
  assert.deepEqual(db.commit(id,0,[rows[0]]),{error:'conflict'})
  assert.throws(()=>db.commit(id,1,[rows[1],{...rows[2],text:''}]))
  assert.equal(db.read(id).rev,1)
  db.commit(id,1,[{...rows[1],text:'Правка на телефоне'}])
  assert.deepEqual(db.read(branch,{id,rev:1}).rows,rows)
  db.commit(branch,1,[{...rows[1],text:'Изменение только в ветке'}])
  assert.equal(db.read(id).rows.find(r=>r.id===rows[1].id).text,'Правка на телефоне')
  assert.deepEqual(other.read(id),{rev:0,rows:[]})
  assert.throws(()=>db.read('../invalid'))
})
test('vector consent is specific to source and chat, stale hits are ignored, errors fall back',async t=>{
  const ctx={extensionSettings:{vectors:{source:'openai',openai_model:'test'}},getRequestHeaders:()=>({})}
  const id=uid(),row={...fact(),text:'обещание'},p=provider(ctx)
  assert.ok(!permitted(p,cfg,id))
  const consent={...cfg,consents:{[id]:stamp([p.key,id])}}
  assert.ok(!permitted(p,consent,uid()))
  assert.ok(!permitted({...p,key:uid()},consent,id))
  const items=[]
  t.mock.method(globalThis,'fetch',async(url,params)=>{
    const data=JSON.parse(params.body)
    assert.equal(data.collectionId,'storymemory_'+id)
    if(data.items)items.push(...data.items)
    return {ok:true,json:async()=>url.endsWith('list')?[]:{metadata:items}}
  })
  await sync(ctx,id,cfg,[row])
  assert.equal(items.length,0)
  await sync(ctx,id,consent,[row])
  const find=()=>queryVectors(ctx,id,consent,[row],'пример')
  assert.deepEqual((await find()).hits,[row.id])
  row.text='другая версия'
  assert.deepEqual((await find()).hits,[])
  globalThis.fetch.mock.mockImplementation(async()=>{throw Error('offline')})
  assert.match((await find()).mode,/недоступны/)
})
