import {defaults,stamp,transcript,projection,rangeFor,previous,requestFor,parseDraft,accepted,material,collect} from './memory.js'
import {setup,settings,review,approve,library,node,button,isOpen,dismiss} from './interface.js'
import {provider,permitted,queryVectors,sync} from './vectors.js'

const context=()=>SillyTavern.getContext()
const KEY='storyMemory',TAG='storymemory_recall'
const cfg=()=>({...defaults,...context().extensionSettings[KEY]})
const warning=e=>toastr.warning(e instanceof Error?e.message:String(e),'StoryMemory')
const notify=msg=>{if(cfg().notify) toastr.info(msg,'StoryMemory')}
let active=false,panel,indicator,command,autoTimer,work,trace,epoch=0,moduleReady=false
const waiting=new Set(),handlers=[],indexStatus=new Map()
const clear=()=>context().setExtensionPrompt(TAG,'',1,1,false,0)
const actor=ctx=>ctx.name2||ctx.characters[ctx.characterId]?.name||''
async function tokenCount(text){
  try {
    const n=await context().getTokenCountAsync(text)
    if(Number.isFinite(n)&&n>0) return Math.ceil(n)
  } catch { /* Offline tokenizer. */ }
  return Math.ceil(Array.from(text).length/2)
}
const chars=ctx=>[...new Set([actor(ctx),ctx.name1].filter(Boolean))]
function scope(ctx=context()){
  if(ctx.groupId!=null&&ctx.groupId!=='') return
  const avatar=ctx.characters[ctx.characterId]?.avatar
  const integrity=ctx.chatMetadata?.integrity
  if(!avatar||!ctx.chatId||!integrity) return
  const id=stamp([avatar,integrity])
  const pointer=ctx.chatMetadata[KEY]
  const fork=ctx.chatMetadata.main_chat && pointer?.avatar===avatar && pointer.id!==id?pointer:null
  return {id,fork,avatar}
}
function same(id){return active&&scope()?.id===id}
async function api(action,payload={}){
  const res=await fetch('/api/plugins/storymemory/'+action,{
    method:'POST',headers:{...context().getRequestHeaders(),'X-StoryMemory':'1'},body:JSON.stringify(payload),
    cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000),
  })
  if(res.status===404) throw Error('Установите серверный модуль StoryMemory и перезапустите Таверну.')
  if(res.status===409) throw Error('Память изменилась в другой вкладке. Откройте её заново.')
  if(!res.ok) throw Error('Не удалось открыть или сохранить память. Проверьте подключение и доступ к данным.')
  return res.json()
}
const signature=lines=>stamp(lines.map(l=>l.id))
function guard(doc) {
  if(!same(doc.id)||doc.epoch!==epoch||signature(transcript(context().chat))!==doc.signature)
    throw Error('Чат или сообщения изменились. Откройте память заново.')
}
async function read(swipe=false){
  const ctx=context(),local=scope(ctx),version=epoch
  if(!local) throw Error('Откройте сохранённый одиночный чат с персонажем.')
  const lines=transcript(ctx.chat,swipe)
  const data=await api('read',local)
  if(!same(local.id)||version!==epoch) throw Error('Чат сменился.')
  return {...local,epoch:version,lines,rev:data.rev,state:projection(data.rows,lines),
    signature:signature(lines),actor:actor(ctx),config:cfg()}
}
const vectorPool=doc=>material(doc.state,doc.lines,doc.actor,doc.config)
async function indexChat(doc,force=false,report=()=>{}){
  guard(doc)
  const ctx=context(),p=provider(ctx)
  if(!permitted(p,doc.config,doc.id)){
    if(force) throw Error('Проверьте источник Vector Storage, переключатель векторов и согласие в настройках.')
    return
  }
  try{
    await sync(ctx,doc.id,doc.config,vectorPool(doc),(n,total)=>{
      indexStatus.set(doc.id,'Векторы · '+n+' из '+total)
      if(same(doc.id)) showStatus()
      report(n,total)
    },force,()=>same(doc.id)&&epoch===doc.epoch&&permitted(provider(context()),cfg(),doc.id))
  }catch(e){
    indexStatus.set(doc.id,'Векторы недоступны · поиск по словам')
    if(same(doc.id)) showStatus()
    if(force) throw e
  }
}
async function save(doc,rows){
  guard(doc)
  const result=await api('commit',{id:doc.id,rev:doc.rev,rows})
  if(!same(doc.id)) return
  trace=null
  clear()
  const ctx=context()
  ctx.chatMetadata[KEY]={id:doc.id,avatar:doc.avatar,rev:result.rev}
  try{await ctx.saveMetadata()}catch{warning('База сохранена, но не удалось записать метку для ответвления. Сохраните чат.')}
  if(!same(doc.id)) return
  notify('Память сохранена')
  void read().then(d=>indexChat(d)).catch(()=>{})
}
function modelLabel(ctx){
  const chat=ctx.chatCompletionSettings
  const providerName=ctx.customProviders?.active?.()||chat?.chat_completion_source
  return ctx.mainApi==='openai'?[providerName,chat?.chat_completion_source==='custom'?chat.custom_model:ctx.getChatCompletionModel?.()].filter(Boolean).join(' · ')||'Chat Completion':ctx.mainApi
}
async function digest(arg='',automatic=false) {
  if(isOpen()||work) {if(!automatic) warning('Завершите текущую проверку.');return ''}
  const token=work={}
  clearTimeout(autoTimer)
  let doc
  try{
    if(context().isGenerating()) throw Error('Дождитесь окончания генерации.')
    doc=await read()
    const {id,config:c,state,lines}=doc
    if(automatic&&(waiting.has(id)||c.mode!=='auto')) return ''
    let selected=rangeFor(arg,lines,state)
    if(automatic){
      if(selected.length<c.interval) return ''
      selected=selected.slice(0,c.interval)
    }
    const prior=previous(state,selected)
    const request=requestFor(selected,prior,c,doc.actor)
    // The active ST tokenizer may be remote. Estimate locally until the user approves.
    const estimate=Math.ceil(Array.from(request.systemPrompt+'\n'+request.prompt).length/2.5)
    const range='Сообщения №'+selected[0].no+'–'+selected.at(-1).no+' · '+selected.length+' шт.'
    const model=modelLabel(context())
    let retry=false
    while(work===token){
      guard(doc)
      if(!await approve({range,estimate,prior,model,retry,automatic})){
        if(automatic) waiting.add(id)
        break
      }
      guard(doc)
      const ctx=context()
      if(ctx.isGenerating()||modelLabel(ctx)!==model) throw Error('Подключение изменилось или модель занята. Повторите команду.')
      notify('Создаю сводку · '+range)
      let draft
      try{
        const answer=await ctx.generateRaw({...request,trimNames:false,responseLength:2200})
        guard(doc)
        draft=parseDraft(answer,selected,prior,c)
      }catch(err){
        if(!same(id)) break
        guard(doc)
        warning('Не удалось получить сводку в ожидаемом формате. Память не изменилась.')
        retry=true
        continue
      }
      if(!c.preview&&!draft.facts.some(f=>f.proposal)){
        await save(doc,accepted(draft));waiting.delete(id);break
      }
      const result=await review(draft,range+' · ≈ '+estimate.toLocaleString('ru-RU')+' входных токенов',chars(ctx),rows=>save(doc,rows))
      if(result==='retry'){retry=true;continue}
      if(result==='saved') waiting.delete(id)
      else if(automatic) waiting.add(id)
      break
    }
  }catch(err){
    if(!automatic||doc&&doc.lines.length&&!String(err.message).startsWith('Нет новых')) warning(err)
  }finally{if(work===token)work=null}
  return ''
}
async function configure(){
  const local=scope()
  await settings(cfg(),context(),local?.id,async value=>{
    const ctx=context()
    ctx.extensionSettings[KEY]=value
    ctx.saveSettingsDebounced()
    clear()
    trace=null
    if(local&&same(local.id)){
      waiting.delete(local.id)
      indexStatus.delete(local.id)
      void read().then(d=>indexChat(d)).catch(()=>{})
    }
    showStatus()
    schedule()
  },command?.name)
}
async function lookup(doc,query){
  const pool=vectorPool(doc)
  const res=await queryVectors(context(),doc.id,doc.config,pool,query)
  const selected=await collect({pool,query,hits:res.hits,state:doc.state,lines:doc.lines,cfg:doc.config,count:tokenCount})
  return {...selected,mode:res.mode,id:doc.id}
}
async function jump(doc,id){
  if(!same(doc.id)) return
  const no=transcript(context().chat).find(l=>l.id===id)?.no
  if(no==null) return warning('Сообщение изменилось.')
  const el=()=>document.querySelector('#chat .mes[mesid="'+no+'"]')
  if(!el()) await context().executeSlashCommandsWithOptions('/chat-render '+String(context().chat.length-no+1))
  if(!same(doc.id)) return
  const target=el()
  if(!target) return warning('Найдите сообщение №'+no+' в истории.')
  target.scrollIntoView({block:'center'})
  target.animate?.([{outline:'2px solid #87bf97'},{outline:'2px solid transparent'}],{duration:2000})
}
function vectorLabel(id){
  const source=provider(context())
  if(!cfg().vectors) return 'векторы отключены'
  if(!source.available) return 'поиск по словам'
  if(!permitted(source,cfg(),id)) return 'ожидается согласие на векторы'
  return indexStatus.get(id)||'Vector Storage · '+source.label
}
async function openLibrary(){
  if(work||isOpen()) return
  try{
    let next
    do{
      const doc=await read()
      const {state,lines,id}=doc
      const range=ids=>[...new Set([ids[0],ids.at(-1)])].map(key=>lines[state.pos.get(key)]?.no).join('–')
      next=await library({state,lines,people:chars(context()),range,save:rows=>save(doc,rows),
        trace:trace?.id===id?trace:null,status:()=>vectorLabel(id),jump:key=>jump(doc,key),
        probe:q=>{guard(doc);return lookup(doc,q)},reindex:fn=>indexChat(doc,true,fn)})
    }while(next==='again')
    if(next==='settings') await configure()
    if(next==='digest') await digest()
  }catch(e){warning(e)}
}
function filterWorkingCopy(chat,lines,removed){
  const originals=context().chat
  if(chat===originals) return
  const skip=new Set(lines.filter(l=>removed.has(l.id)).map(l=>l.no))
  const slots=new Map()
  originals.forEach((m,no)=>{
    if(m.is_system) return
    const key=JSON.stringify([m.name,m.send_date,m.mes])
    if(!slots.has(key)) slots.set(key,[])
    slots.get(key).push(no)
  })
  for(let i=chat.length-1;i>=0;i--){
    const m=chat[i]
    if(m.is_system||m.extra?.tool_invocations?.length) continue
    const no=slots.get(JSON.stringify([m.name,m.send_date,m.original_mes??m.mes]))?.pop()
    if(skip.has(no)) chat.splice(i,1)
  }
}
async function intercept(chat,_size,_abort,type){
  clear()
  trace=null
  if(!active||!scope()||!cfg().recall||['quiet','impersonate'].includes(type)) return
  const id=scope().id
  try{
    const doc=await read(type==='swipe')
    if(!doc.state.live.length) return
    const query=doc.lines.slice(-(doc.config.depth+1)).map(l=>l.text.slice(-550)).join('\n')
    const result=await lookup(doc,query)
    if(!same(id)||doc.epoch!==epoch||!cfg().recall||signature(transcript(context().chat,type==='swipe'))!==doc.signature) return
    context().setExtensionPrompt(TAG,result.content,1,1,false,0)
    filterWorkingCopy(chat,doc.lines,result.removed)
    trace=result
  }catch{if(same(id)) notify('Память недоступна. История передана без сокращений StoryMemory.')}
}
function schedule(){
  clearTimeout(autoTimer)
  const local=scope()
  if(!moduleReady||!local||cfg().mode!=='auto'||waiting.has(local.id)) return
  autoTimer=setTimeout(()=>{
    if(!same(local.id)||cfg().mode!=='auto') return
    if(context().isGenerating()||isOpen()||work||document.hidden){schedule();return}
    void digest('',true)
  },12000)
}
function showStatus(){
  if(!indicator||!moduleReady) return
  const local=scope()
  indicator.textContent=local?vectorLabel(local.id):'Откройте одиночный чат с персонажем.'
}
function switchChat(){
  epoch++
  clearTimeout(autoTimer)
  trace=null
  clear()
  dismiss()
  showStatus()
  // A new branch inherits records but must build its own vector collection.
  if(active&&scope()?.fork&&cfg().vectors) void read().then(d=>indexChat(d)).catch(()=>{})
}
function watch(key,fn){
  const ctx=context(),event=ctx.eventTypes[key]
  if(event){ctx.eventSource.on(event,fn);handlers.push([event,fn])}
}
function register(){
  const ctx=context(),parser=ctx.SlashCommandParser
  const name=parser.commands.memory?'storymemory':'memory'
  if(parser.commands[name]){warning('Команда уже занята. Используйте кнопку «Сводка».');return}
  command=ctx.SlashCommand.fromProps({name,callback:(_args,value)=>digest(String(value??'')),
    helpString:'Сводка по номерам сообщений текущего чата. Без диапазона — после последней сводки.',
    unnamedArgumentList:[ctx.SlashCommandArgument.fromProps({description:'1-15',typeList:[ctx.ARGUMENT_TYPE.STRING],isRequired:false})]})
  parser.addCommandObject(command)
  if(name!=='memory') warning('Команда /memory занята. Для StoryMemory используйте /storymemory.')
}
export function activate(){
  if(active) return
  active=true
  globalThis.storyMemoryRecall=intercept
  panel=node(document.querySelector('#extensions_settings'),'div','','sm-panel inline-drawer')
  const head=node(panel,'div','','inline-drawer-toggle inline-drawer-header')
  node(head,'b','StoryMemory · Сюжетная память')
  node(head,'div','','inline-drawer-icon fa-solid fa-circle-chevron-down down')
  const content=node(panel,'div','','inline-drawer-content')
  indicator=node(content,'small','Проверка локальной базы…')
  const buttons=node(content,'div','','sm-buttons')
  button(buttons,'Память чата',openLibrary,'menu_button')
  button(buttons,'Сводка',()=>digest(),'menu_button')
  button(buttons,'Настройки',configure,'menu_button')
  const help=node(content,'small')
  register()
  help.textContent='Диапазон — /'+(command?.name||'memory')+' 1-15. Без номеров — новые сообщения.'
  const install=button(content,'Установить модуль SQLite',setup,'menu_button')
  install.hidden=true
  const current=panel
  moduleReady=false
  void api('status').then(()=>{if(panel===current){moduleReady=true;showStatus()}}).catch(()=>{
    if(panel!==current) return
    indicator.textContent='Модуль SQLite недоступен. Проверьте установку.'
    install.hidden=false
  })
  watch('CHAT_CHANGED',switchChat)
  for(const event of ['MESSAGE_RECEIVED','MESSAGE_SENT','MESSAGE_EDITED','MESSAGE_DELETED','MESSAGE_SWIPED','GENERATION_ENDED']) watch(event,schedule)
  document.querySelector('#send_textarea')?.addEventListener('input',schedule)
}
export function disable(){
  if(!active) return
  active=false
  switchChat()
  document.querySelector('#send_textarea')?.removeEventListener('input',schedule)
  const ctx=context()
  for(const [event,handler] of handlers.splice(0)) ctx.eventSource.removeListener(event,handler)
  if(command&&ctx.SlashCommandParser.commands[command.name]===command) delete ctx.SlashCommandParser.commands[command.name]
  command=null
  delete globalThis.storyMemoryRecall
  panel?.remove()
  panel=indicator=null
}
