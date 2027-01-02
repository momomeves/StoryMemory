import {stamp} from './memory.js'

const sources=['transformers','openai','openrouter','cohere','togetherai','electronhub','ollama','llamacpp','vllm','nomicai','palm','chutes','nanogpt','mistral']
export function provider(ctx,cfg={},id){
  const own=cfg.connections?.[id]?.embedding
  if(!own||own.mode==='inherit') return inherited(ctx)
  const {mode,threshold}=own
  const source=mode==='local'?'transformers':mode==='ollama'?'ollama':mode==='api'?own.api:''
  const invalid=label=>({available:false,label})
  if(!source||(mode==='api'&&!['openai','openrouter'].includes(source))) return invalid('Неподдерживаемый источник')
  if(!Number.isFinite(threshold)||threshold<0||threshold>1) return invalid('Порог должен быть от 0 до 1')
  const body={source}
  if(source==='ollama'){
    try{
      const url=new URL(own.url)
      if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash) throw Error()
      body.apiUrl=url.href.replace(/\/$/,'')
      body.keep=false
    }catch{return invalid('Проверьте адрес Ollama без ключей и паролей')}
  }
  const local=source==='transformers'
  if(!local){
    const model=own.model?.trim()
    if(!model||model.length>160) return invalid('Укажите модель эмбеддингов')
    body.model=model
  }
  return {body,available:true,key:stamp(body),external:!local,local,threshold,
    label:local?'Встроенная модель Таверны':source+' · '+body.model}
}
function inherited(ctx) {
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
const phases={query:'Поиск',list:'Чтение индекса',insert:'Запись в индекс',delete:'Обновление индекса'}
class VectorFailure extends Error {}
function failure(action,message){
  return new VectorFailure(phases[action]+' · '+message)
}
function httpHint(code){
  if(code===401||code===403) return 'Обновите страницу Таверны и проверьте вход.'
  if(code===404) return 'Таверна не нашла обработчик Vector Storage.'
  if(code===400||code===422) return 'Таверна отклонила параметры запроса.'
  if(code===429) return 'Сервис ограничил частоту запросов.'
  if(code>=500) return 'Ошибка на стороне сервера. Проверьте вывод Termux.'
  return 'Запрос не выполнен.'
}
// Never show raw response bodies, endpoint URLs, credentials or message text.
function request(ctx,id,p){
  return async(action,data,ms=20000)=>{
    const controller=new AbortController()
    const timer=setTimeout(()=>controller.abort(),ms)
    try{
      const payload=JSON.stringify({...p.body,collectionId:'storymemory_'+id,...data})
      const headers=ctx.getRequestHeaders()
      let res
      try{
        res=await fetch('/api/vector/'+action,{method:'POST',headers,body:payload,
          signal:controller.signal,redirect:'manual',cache:'no-store'})
      }catch(e){
        if(controller.signal.aborted||e?.name==='TimeoutError') throw failure(action,'Нет ответа за '+(ms/1000).toLocaleString('ru-RU')+' с.')
        if(e?.name==='AbortError') throw failure(action,'Запрос прерван.')
        throw failure(action,'Браузер не получил ответ от Таверны. Проверьте соединение и доступ к серверу.')
      }
      if(res.type==='opaqueredirect'||(res.status>=300&&res.status<400))
        throw failure(action,'Таверна перенаправила запрос. Проверьте вход и журнал индекса в Termux. Повтора не было.')
      if(!res.ok) throw failure(action,'HTTP '+res.status+'. '+httpHint(res.status))
      if(action!=='query'&&action!=='list') return
      let value
      try{ value=await res.json() }
      catch{
        if(controller.signal.aborted) throw failure(action,'Время чтения ответа истекло.')
        throw failure(action,'Таверна вернула ответ не в формате JSON.')
      }
      const entries=action==='list'?value:value?.metadata
      if(!Array.isArray(entries))
        throw failure(action,'Неожиданный формат данных Vector Storage.')
      return value
    }finally{clearTimeout(timer)}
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
  return !!(cfg.vectors&&p.available&&(!(p.external||p.local)||cfg.consents?.[id]===stamp([p.key,id])))
}
export async function sync(ctx,id,cfg,pool,onProgress=()=>{},rebuild=false,stillAllowed=()=>true) {
  const source=provider(ctx,cfg,id)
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
      if(provider(ctx,cfg,id).key!==source.key) throw Error('Источник изменился. Повторите индексацию.')
      const batch=todo.splice(0,5).map(({hash,text,index})=>({hash,text,index}))
      await send('insert',{items:batch},90000)
      progress+=batch.length
      onProgress(progress,items.size)
    }
  })
  jobs.set(id,job)
  try {await job} finally {if(jobs.get(id)===job)jobs.delete(id)}
}
export async function queryVectors(ctx,id,cfg,pool,text,probe){
  const source=provider(ctx,cfg,id)
  const words='по словам и свойствам',notes=[]
  const skip=reason=>({hits:[],mode:words,notes:[reason]})
  if(!cfg.vectors) return skip('Векторный поиск выключен в StoryMemory.')
  if(!source.available) return skip('Проверьте источник эмбеддингов в настройках StoryMemory. '+source.label)
  if(!permitted(source,cfg,id)) return skip('Для этого чата нужно разрешить векторы в настройках StoryMemory.')
  if(!text.trim()||!pool.length) return skip('Нет доступных записей или поисковой фразы.')
  const send=request(ctx,id,source)
  let start=Date.now(),stage='Подготовка'
  const elapsed=()=>Math.max(0,Date.now()-start)+' мс'
  try {
    const items=chunks(pool)
    if(probe){
      stage='Чтение индекса'
      probe.progress?.('Проверяю индекс этого чата…')
      start=Date.now()
      const saved=new Set((await send('list',{},10000)).map(Number))
      const current=[...items.values()].filter(item=>saved.has(item.hash))
      const indexed=current.length
      probe.onIndex?.(new Set(current.map(item=>item.id)))
      notes.push('Индекс этого чата · '+indexed+' из '+items.size+' актуальных фрагментов · '+elapsed())
      if(!saved.size) notes.push('Индекс пуст. Проверьте, завершилась ли индексация.')
      else if(indexed<items.size) notes.push('Индекс неполный. Часть записей пока доступна только по словам.')
      if(probe.stillAllowed&&!probe.stillAllowed(source.key)) return skip('Изменились чат или настройки. Проверка остановлена.')
      probe.progress?.('Проверяю поиск · ожидание до 30 с…')
    }
    stage='Поиск'
    start=Date.now()
    const result=await send('query',{searchText:text,topK:18,threshold:source.threshold},probe?30000:4500)
    // Only take identities from the index. Never inject text from stale records.
    const hits=new Set()
    for(const entry of result.metadata){
      const current=items.get(Number(entry?.hash))
      if(current&&current.text===entry.text) hits.add(current.id)
    }
    if(probe){
      notes.push('Поиск · '+elapsed()+' · совпадений по смыслу '+hits.size+' · порог '+source.threshold.toLocaleString('ru-RU'))
      if(!result.metadata.length) notes.push('Сервис ответил, совпадений выше порога нет.')
      else if(!hits.size) notes.push('Найденные фрагменты не совпали с актуальной памятью чата.')
    }
    return {hits:[...hits],mode:hits.size?'по словам, свойствам и смыслу':words+' · векторы доступны',notes}
  } catch(e) {
    const message=e instanceof VectorFailure?e.message:stage+' · Внутренняя ошибка StoryMemory.'
    notes.push(message+' · '+elapsed())
    return {hits:[],mode:words+' · векторы недоступны',notes}
  }
}
