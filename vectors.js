import {stamp} from './memory.js'

const sources=['transformers','openai','openrouter','cohere','togetherai','electronhub','ollama','llamacpp','vllm','nomicai','palm','chutes','nanogpt','mistral']
export function provider(ctx) {
  const v=ctx.extensionSettings.vectors
  const source=v?.source
  if(!sources.includes(source)) return {label:source||'не выбран',available:false}
  const body={source}
  const model=v[source==='palm'?'google_model':source+'_model']
  if(model) body.model=model
  if(['ollama','llamacpp','vllm'].includes(source)){
    body.apiUrl=v.use_alt_endpoint?v.alt_endpoint_url:ctx.textCompletionSettings?.server_urls?.[source]
    if(!body.apiUrl) return {available:false,label:source+' · не настроен адрес'}
    if(source==='ollama') body.keep=!!v.ollama_keep
  }
  return {body,available:true,key:stamp(body),external:source!=='transformers',
    label:[source,model].filter(Boolean).join(' · '),threshold:Number(v.score_threshold??0.3)}
}
function request(ctx,id,p){
  return async(action,data,ms=20000)=>{
    const res=await fetch('/api/vector/'+action,{method:'POST',headers:ctx.getRequestHeaders(),
      body:JSON.stringify({...p.body,collectionId:'storymemory_'+id,...data}),
      signal:AbortSignal.timeout(ms),redirect:'error',cache:'no-store'})
    if(!res.ok) throw Error('Vector Storage недоступен. Проверьте его настройки и повторите индексацию.')
    if(action==='query'||action==='list') return res.json()
  }
}
function chunks(pool) {
  const items=new Map()
  for(const row of pool) {
    const full=[row.subject,row.property,row.searchNames,row.text].filter(Boolean).join(' · ')
    for(let i=0;i<full.length;i+=850) {
      const text=full.slice(i,i+900)
      const hash=Number.parseInt(stamp([row.id,i,text]).slice(0,13),16)
      items.set(hash,{text,hash,id:row.id,index:i})
      if(i+900>=full.length) break
    }
  }
  return items
}
const jobs=new Map()
export function permitted(p,cfg,id){
  return !!(cfg.vectors&&p.available&&(!p.external||cfg.consents?.[id]===stamp([p.key,id])))
}
export async function sync(ctx,id,cfg,pool,onProgress=()=>{},rebuild=false,stillAllowed=()=>true) {
  const source=provider(ctx)
  if(!permitted(source,cfg,id)) return
  const previous=jobs.get(id)
  const job=(previous?previous.catch(()=>{}):Promise.resolve()).then(async()=>{
    if(!stillAllowed()) return
    const send=request(ctx,id,source),items=chunks(pool)
    const saved=await send('list',{})
    const drop=saved.filter(h=>rebuild||!items.has(h))
    if(drop.length) await send('delete',{hashes:drop})
    const indexed=new Set(rebuild?[]:saved)
    const todo=Array.from(items.values()).filter(v=>!indexed.has(v.hash))
    let progress=items.size-todo.length
    onProgress(progress,items.size)
    while(todo.length){
      if(!stillAllowed()) throw Error('Индексация остановлена.')
      if(provider(ctx).key!==source.key) throw Error('Источник изменился. Повторите индексацию.')
      const batch=todo.splice(0,5).map(({hash,text,index})=>({hash,text,index}))
      await send('insert',{items:batch},90000)
      progress+=batch.length
      onProgress(progress,items.size)
    }
  })
  jobs.set(id,job)
  try {await job} finally {if(jobs.get(id)===job)jobs.delete(id)}
}
export async function queryVectors(ctx,id,cfg,pool,text) {
  const source=provider(ctx)
  if(!permitted(source,cfg,id)||!text.trim()||!pool.length) return {hits:[],mode:'по словам и свойствам'}
  try {
    const items=chunks(pool)
    const result=await request(ctx,id,source)('query',{searchText:text,topK:18,threshold:source.threshold},4500)
    // Only take identities from the index. Never inject text from an old swipe or another collection.
    const hits=new Set()
    for(const entry of result.metadata){
      const current=items.get(entry.hash)
      if(current&&current.text===entry.text) hits.add(current.id)
    }
    return {hits:[...hits],mode:'по словам, свойствам и смыслу'}
  } catch {
    return {hits:[],mode:'по словам и свойствам · векторы недоступны'}
  }
}
