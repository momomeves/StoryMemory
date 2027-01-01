import test from 'node:test'
import assert from 'node:assert/strict'
import {provider,queryVectors,sync} from '../vectors.js'
import {fact,stamp,uid} from '../memory.js'

function setup(t){
  const ctx={extensionSettings:{vectors:{source:'ollama',use_alt_endpoint:true,
    alt_endpoint_url:'http://local.invalid:11434',ollama_model:'bge-m3:latest'}},getRequestHeaders:()=>({})}
  const id=uid(),pool=[{...fact(),text:'test data'}],key=provider(ctx).key
  const cfg={vectors:true,consents:{[id]:stamp([key,id])}}
  const requests=[],items=[]
  const api={
    list:()=>Response.json(items.map(x=>x.hash)),
    insert:({items:batch})=>{items.push(...batch);return new Response()},
    query:()=>Response.json({metadata:items}),
  }
  t.mock.method(globalThis,'fetch',async(path,options)=>{
    const body=JSON.parse(options.body),op=path.split('/').pop()
    requests.push(op)
    assert.equal(body.collectionId,'storymemory_'+id)
    assert.equal(body.source,'ollama')
    assert.equal(options.redirect,'manual')
    if(op==='list') assert.ok(!body.searchText)
    return api[op](body,options)
  })
  return {api,requests,pool,items,ctx,cfg,
    sync:()=>sync(ctx,id,cfg,pool),
    query:probe=>queryVectors(ctx,id,cfg,pool,'test query',probe)}
}

test('probe reads this chat index, reports current fragments, then sends one embedding request',async t=>{
  const {sync,query,pool,requests}=setup(t)
  await sync()
  requests.length=0
  const progress=[]
  const result=await query({progress:x=>progress.push(x)})
  assert.deepEqual(requests,['list','query'])
  assert.deepEqual(result.hits,[pool[0].id])
  assert.match(result.notes.join(' '),/1 из 1/)
  assert.equal(progress.length,2)
  pool[0].text='changed'
  const stale=await query({})
  assert.deepEqual(stale.hits,[])
  assert.match(stale.notes.join(' '),/0 из 1.*неполный.*не совпали/)
})
test('empty index and a successful search with no hits differ from an outage',async t=>{
  const {query}=setup(t)
  const result=await query({})
  assert.match(result.notes.join(' '),/Индекс пуст.*совпадений выше порога нет/)
  assert.match(result.mode,/векторы доступны/)
})
test('manual probe identifies index or query failures and does not expose errors or repeat requests',async t=>{
  const {api,query,requests}=setup(t)
  api.list=()=>new Response('test secret',{status:403})
  const bad=await query({})
  assert.deepEqual(requests,['list'])
  assert.match(bad.notes.join(' '),/Чтение индекса.*HTTP 403/)
  api.list=()=>Response.json([])
  for(const [reply,expected] of [
    [()=>new Response('test secret',{status:500}),/HTTP 500/],
    [()=>new Response('test secret'),/JSON/],
    [()=>Response.json({unexpected:'test secret'}),/формат/],
    [()=>({type:'opaqueredirect',status:0}),/перенаправила/],
    [()=>{throw new TypeError('test secret')},/Браузер/],
  ]){
    requests.length=0
    api.query=reply
    const result=await query({})
    assert.deepEqual(requests,['list','query'])
    assert.match(result.mode,/недоступны/)
    assert.deepEqual(result.hits,[])
    assert.match(result.notes.at(-1),expected)
    assert.doesNotMatch(JSON.stringify(result),/test secret|test query|local.invalid|test data/)
  }
})
test('normal lookup retains 4500 ms timeout, manual query gets 30 s, no retries',async t=>{
  const {api,query,requests}=setup(t)
  const timers=[]
  t.mock.method(globalThis,'setTimeout',(fn,ms)=>{timers.push(ms);if(ms!==10000) queueMicrotask(fn)})
  api.query=(_,options)=>new Promise((resolve,reject)=>{
    options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true})
  })
  for(const probe of [undefined,{}]){
    const result=await query(probe)
    assert.match(result.notes.at(-1),/Нет ответа/)
  }
  assert.deepEqual(timers,[4500,10000,30000])
  assert.deepEqual(requests,['query','list','query'])
})
test('chat or consent changes before the probe stop it without sending query text',async t=>{
  const {query,cfg,requests}=setup(t)
  await query({stillAllowed:()=>false})
  assert.deepEqual(requests,['list'])
  cfg.consents={}
  assert.match((await query({})).notes[0],/разрешить/)
  assert.deepEqual(requests,['list'])
})
