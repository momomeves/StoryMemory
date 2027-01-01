import test from 'node:test'
import assert from 'node:assert/strict'
import {accepted,collect,defaults,material,parseDraft,projection,transcript} from '../memory.js'
import {queryVectors,sync} from '../vectors.js'

const lines=transcript(Array.from({length:25},(_,n)=>({name:'Тест',mes:'Исходная реплика '+n})))
const disk='Максим спросил, что делать со снимками. Вера попросила оставить снимки на диске.'
const past='Вера подтвердила, что они с Максимом расстались три года назад.'
const intro='По утрам на площади начинался концерт. '.repeat(11).trim()
const photo='Фотограф Максим, бывший Веры.'
const cfg={...defaults,shareSummaries:true,budget:320}
const rows=()=>accepted(parseDraft(JSON.stringify({
  episode:[intro,disk,past,'Вера купила билет в театр.'].join('\n\n'),
  facts:[{text:'Тайна',known:[],lines:[7]},{text:photo,lines:[8]}]
}),lines.slice(0,21),[],cfg))
function setup(records=rows(),opts={}){
  const state=projection(records,lines),report=[],config={...cfg,...opts}
  const pool=material(state,lines,'Тест',config,true,report)
  const find=(query,hits=[],over={})=>collect({query,hits,state,lines,pool,cfg:{...config,...over},count:s=>s.length})
  return {state,report,pool,find}
}
test('per-chat summary permission does not expose a closed fact or the original transcript',()=>{
  const locked=setup(rows(),{shareSummaries:false})
  assert.deepEqual(locked.pool.map(r=>r.text),[photo])
  assert.equal(locked.report[0].canShare,true)
  const {pool,report}=setup()
  assert.equal(report[0].onlyArchive,true)
  assert.ok(pool.some(r=>r.text===disk))
  assert.ok(!pool.some(r=>r.type==='line'||r.text==='Тайна'))
})
test('deleted, disabled, wrong and unverified facts still block the associated episode',()=>{
  for(const patch of [{deleted:true},{off:true},{wrong:true},{needsSource:true}]){
    const records=rows()
    Object.assign(records[1],patch)
    const {report,pool}=setup(records)
    assert.equal(report[0].canShare,false)
    assert.deepEqual(pool.map(r=>r.text),[photo])
  }
})
test('a direct match beats a same-scene vector hit, even offline or if the whole summary exceeds budget',async()=>{
  const {pool,find}=setup()
  const profile=pool.find(r=>r.text===photo)
  for(const hits of [[],[profile.id],pool.map(r=>r.id).reverse()]){
    const res=await find('снимки Максима на диске',hits)
    assert.equal(res.selected[0].text,disk)
    assert.doesNotMatch(res.content,/концерт|Тайна|театр/)
    assert.ok(res.tokens<=cfg.budget)
  }
  assert.equal((await find('Сатурн')).content,'')
  assert.match((await find('снимки на диске',[],{last:true})).content,/диске/)
  const full=await find('снимки на диске',[],{last:true,budget:3000})
  assert.equal(full.content.match(/диске/g).length,1)
  assert.match(full.content,/концерт/)
})
test('same hits in different orders retrieve distinct passages, preserving original IDs',async t=>{
  const {pool,state,find}=setup()
  const items=[],queries=[]
  const ctx={extensionSettings:{vectors:{source:'transformers'}},getRequestHeaders:()=>({})}
  t.mock.method(globalThis,'fetch',async(url,p)=>{
    const data=JSON.parse(p.body)
    if(data.items) items.push(...data.items)
    if(url.endsWith('/query')){
      queries.push(data.searchText)
      const first=queries.length===1?photo:past
      return Response.json({metadata:[...items].sort((a,b)=>Number(b.text===first)-Number(a.text===first))})
    }
    return Response.json(items.map(r=>r.hash))
  })
  await sync(ctx,'test',cfg,pool)
  assert.ok(items.every(r=>!r.text.includes('Тайна')&&!r.text.includes('Исходная')))
  for(const [query,target,other] of [['снимки Максима на диске',disk,past],['Вера и ее бывший',past,disk]]){
    const v=await queryVectors(ctx,'test',cfg,pool,query,{onIndex:ids=>assert.equal(ids.size,pool.length)})
    const res=await find(query,v.hits)
    assert.ok(res.selected.some(r=>r.text===target&&r.id===state.episodes[0].id))
    assert.ok(!res.content.includes(other))
  }
  assert.deepEqual(queries,['снимки Максима на диске','Вера и ее бывший'])
})
test('long unbroken paragraphs and archived lines use bounded excerpts',async()=>{
  const records=rows()
  records[0].text='Птицы летели над парком. '.repeat(100)+disk
  records[1].known=null
  const {pool,find}=setup(records)
  assert.ok(pool.some(r=>r.type==='line'))
  assert.ok(pool.every(r=>r.text.length<=640))
  const result=await find('снимки на диске',[],{budget:780})
  assert.match(result.content,/диске/)
})
