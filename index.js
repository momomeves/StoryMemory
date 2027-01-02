import {episodeMap,archiveGroups,titleOf} from './episodes.js'
import {planAudit,parseAudit,prepareAudit,undoAudit} from './audit.js'
import {exclusions} from './people.js'
import {originalPrompt,defaults,stamp,transcript,projection,rangeFor,previous,requestFor,parseDraft,accepted,material,collect,archived,updateHidden,clearedRows,resetRows} from './memory.js'
import {analyzer,analyze} from './connections.js'
import {chooseRange,auditReview,approveAudit,setup,settings,review,approve,library,node,button,isOpen,dismiss} from './interface.js'
import {provider,permitted,queryVectors,sync} from './vectors.js'

const context=()=>SillyTavern.getContext()
const KEY='storyMemory',TAG='storymemory_recall'
function cfg(){
  const cfg={...defaults,...context().extensionSettings[KEY]}
  if(cfg.prompt===originalPrompt) cfg.prompt=defaults.prompt
  return cfg
}
const warning=e=>toastr.warning(e instanceof Error?e.message:String(e),'StoryMemory')
const notify=msg=>{if(cfg().notify) toastr.info(msg,'StoryMemory')}
let active=false,panel,indicator,command,autoTimer,work,trace,epoch=0,moduleReady=false
let bulkReset=false,archiveTimer,archivePass=0,saving=false,observer
const opened=new Set()
const views=new Map()
let chapters=new Map(),archiveId,wand,shortcut,menuObserver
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
  return {...local,epoch:version,lines,rev:data.rev,state:projection(data.rows,lines),rows:data.rows,
    undo:clearedRows(data.rows,local.id,data.rev),
    signature:signature(lines),actor:actor(ctx),config:cfg()}
}
const vectorPool=(doc,report)=>material(doc.state,doc.lines,doc.actor,{
  ...doc.config,shareSummaries:doc.config.sharedChats?.[doc.id]===true,
},true,report)
async function indexChat(doc,force=false,report=()=>{},manual=false){
  guard(doc)
  const ctx=context(),p=provider(ctx,doc.config,doc.id)
  if(!permitted(p,doc.config,doc.id)){
    if(force||manual) throw Error('Проверьте источник эмбеддингов, переключатель векторов и согласие в настройках StoryMemory.')
    return
  }
  try{
    await sync(ctx,doc.id,doc.config,vectorPool(doc),(n,total)=>{
      indexStatus.set(doc.id,'Векторы · '+n+' из '+total)
      if(same(doc.id)) showStatus()
      report(n,total)
    },force,()=>{
      const current=cfg()
      return same(doc.id)&&epoch===doc.epoch&&provider(context(),current,doc.id).key===p.key&&permitted(p,current,doc.id)&&
        current.sharedChats?.[doc.id]===doc.config.sharedChats?.[doc.id]&&current.archive===doc.config.archive
    })
  }catch(e){
    indexStatus.set(doc.id,'Векторы недоступны · поиск по словам')
    if(same(doc.id)) showStatus()
    if(force||manual) throw e
  }
}
// The archive is a presentation layer. Opening it never toggles is_system.
function paintArchive(){
  const ctx=context(),enabled=active&&archiveId&&scope(ctx)?.id===archiveId
  const items=[]
  for(const block of document.querySelectorAll('#chat .mes[mesid]')){
    block.classList.remove('sm-folded','sm-fold-start')
    block.querySelector(':scope > .sm-unfold')?.remove()
    const no=Number(block.getAttribute('mesid')),m=ctx.chat[no]
    if(enabled&&m?.storyMemoryHidden&&m.is_system) items.push({block,no})
  }
  const firstHidden=new Map()
  if(enabled) for(const [no,ep] of chapters){
    if(ctx.chat[no]?.storyMemoryHidden&&ctx.chat[no]?.is_system&&!firstHidden.has(ep.id)) firstHidden.set(ep.id,no)
  }
  for(const {ep,items:group} of archiveGroups(chapters,items)){
    const first=group[0],expanded=opened.has(ep.id)
    for(const {block} of group) block.classList.toggle('sm-folded',!expanded)
    first.block.classList.add('sm-fold-start')
    const bar=node(null,'div','','sm-unfold')
    const title=titleOf(ep.title)||'Архив'
    const start=firstHidden.get(ep.id)??first.no
    const range='№'+start+(start!==group.at(-1).no?'–'+group.at(-1).no:'')
    const toggle=button(bar,'',async e=>{
      e.stopPropagation()
      const top=bar.getBoundingClientRect().top
      if(!expanded&&first.no>start){
        const pass=epoch
        try{
          await ctx.executeSlashCommandsWithOptions('/chat-render '+String(first.no-start))
        }catch{warning('Нажмите «Показать ещё сообщения», чтобы загрузить начало эпизода.')}
        if(!active||pass!==epoch||!same(archiveId)) return
      }
      if(expanded) opened.delete(ep.id)
      else opened.add(ep.id)
      paintArchive()
      const replacement=document.querySelector('#chat .mes[mesid="'+start+'"] > .sm-unfold')||first.block.querySelector('.sm-unfold')
      const chat=document.querySelector('#chat')
      if(replacement&&chat) chat.scrollTop+=replacement.getBoundingClientRect().top-top
    },'sm-expand')
    node(toggle,'span',expanded?'▾':'▸')
    node(toggle,'span',title,'sm-chapter')
    node(toggle,'span',range,'sm-range')
    toggle.setAttribute('aria-expanded',String(expanded))
    toggle.setAttribute('aria-label',(expanded?'Свернуть ':'Показать ')+title+' · '+range)
    const info=button(bar,'',e=>{
      e.stopPropagation()
      void openLibrary('episode',ep.id)
    },'sm-read')
    node(info,'i','','fa-solid fa-file-lines')
    info.title='Сводка и факты · '+title
    info.setAttribute('aria-label',info.title)
    first.block.prepend(bar)
  }
}
function setHidden(ctx,lines,removed){
  const changes=updateHidden(ctx.chat,lines,removed)
  for(const no of changes){
    const block=document.querySelector('#chat .mes[mesid="'+no+'"]')
    block?.setAttribute('is_system',String(!!ctx.chat[no].is_system))
  }
  if(changes.length) ctx.swipe?.refresh?.()
  paintArchive()
  return changes.length
}
async function applyArchive(doc,commit=false){
  guard(doc)
  const ctx=context()
  // A second device may still have an old chat in memory. Never automatically
  // write that old transcript over a newer revision when just opening the library.
  chapters=episodeMap(doc.state,doc.lines)
  archiveId=doc.id
  const pointer=ctx.chatMetadata[KEY]
  if(!commit&&pointer?.id===doc.id&&pointer.rev<doc.rev){
    paintArchive()
    return
  }
  const removed=doc.config.recall?archived(doc.state,doc.lines,doc.config):new Set()
  const changes=setHidden(ctx,doc.lines,removed)
  if(commit) ctx.chatMetadata[KEY]={id:doc.id,avatar:doc.avatar,rev:doc.rev}
  if(commit||changes){
    try {await ctx.saveMetadata()}
    catch {warning('Не удалось записать отметки архива в чат. Откройте память заново.')}
  }
}
function refreshArchive(){
  clearTimeout(archiveTimer)
  const local=scope(),pass=++archivePass
  if(!active||!moduleReady||!local||saving) return
  if(!context().chatMetadata[KEY]&&!context().chat.some(m=>m.storyMemoryHidden)) return
  archiveTimer=setTimeout(async()=>{
    if(!same(local.id)||pass!==archivePass||saving) return
    if(context().isGenerating()){refreshArchive();return}
    try{
      const doc=await read()
      if(pass!==archivePass||saving) return
      await applyArchive(doc)
    }catch{if(same(local.id)&&pass===archivePass)notify('Не удалось сверить архив с памятью. Откройте память чата.')}
  },300)
}
async function save(doc,rows,operation='commit'){
  guard(doc)
  if(saving||context().isGenerating()) throw Error('Дождитесь окончания генерации или сохранения.')
  if(operation!=='commit'&&!bulkReset&&rows.length>256)
    throw Error('Для очистки более 256 записей обновите серверный модуль StoryMemory. Ничего не изменено.')
  saving=true
  ++archivePass
  try{
    const bulk=operation!=='commit'&&bulkReset
    const result=await api(bulk?operation:'commit',{id:doc.id,rev:doc.rev,rows:bulk?undefined:rows})
    if(!same(doc.id)||doc.epoch!==epoch) return
    trace=null
    clear()
    let updated
    try{
      updated=await read()
      const stored=new Map(updated.rows.map(r=>[r.id,r]))
      if(updated.rev!==result.rev||rows.some(r=>!stored.has(r.id)||!!stored.get(r.id).deleted!==!!r.deleted))
        throw Error('Unexpected snapshot')
      await applyArchive(updated,true)
    }catch{
      if(same(doc.id)) warning('База подтвердила запись, но проверка не завершилась. Откройте «Память чата» перед повтором.')
      return
    }
    if(!same(doc.id)) return
    if(operation==='clear') {waiting.add(doc.id);indexStatus.delete(doc.id);showStatus()}
    if(operation==='restore') waiting.delete(doc.id)
    const changed=rows.some(r=>updated.state.stale.has(r.id))
    if(changed) warning('Записи сохранены. Сверьте исходные сообщения в разделе «На проверке».')
    else notify(operation==='clear'?'Память чата очищена':operation==='restore'?'Память восстановлена':'Память сохранена')
    void indexChat(updated).catch(()=>{})
  }finally{saving=false}
}
async function digest(arg='',automatic=false,pick=false) {
  if(isOpen()||work) {if(!automatic) warning('Завершите текущую проверку.');return ''}
  const token=work={}
  clearTimeout(autoTimer)
  let doc
  try{
    if(context().isGenerating()) throw Error('Дождитесь окончания генерации.')
    doc=await read()
    const {id,config:c,state,lines}=doc
    if(automatic&&(waiting.has(id)||c.mode!=='auto')) return ''
    if(pick){
      arg=await chooseRange(lines,state,command?.name)
      if(!arg) return ''
      guard(doc)
    }
    let selected=rangeFor(arg,lines,state)
    if(automatic){
      if(selected.length<c.interval) return ''
      selected=selected.slice(0,c.interval)
    }
    const blocked=await exclusions(context(),c,state.dir)
    guard(doc)
    const prior=previous(state,selected)
    const request=requestFor(selected,prior,c,doc.actor)
    // The active ST tokenizer may be remote. Estimate locally until the user approves.
    const estimate=Math.ceil(Array.from(request.systemPrompt+'\n'+request.prompt).length/2.5)
    const range='Сообщения №'+selected[0].no+'–'+selected.at(-1).no+' · '+selected.length+' шт.'
    const target=analyzer(context(),c,id)
    const model=target.label
    let retry=false
    while(work===token){
      guard(doc)
      if(!await approve({range,estimate,prior,model,retry,automatic})){
        if(automatic) waiting.add(id)
        break
      }
      guard(doc)
      const ctx=context()
      if(ctx.isGenerating()||analyzer(ctx,cfg(),id).key!==target.key) throw Error('Подключение изменилось или модель занята. Повторите команду.')
      notify('Создаю сводку · '+range)
      let draft
      try{
        const answer=await analyze(ctx,cfg(),id,target,request)
        guard(doc)
        draft=parseDraft(answer,selected,prior,c,state.dir,blocked)
      }catch(err){
        if(!same(id)) break
        guard(doc)
        warning('Не удалось получить сводку. Проверьте профиль и формат ответа. Память не изменилась.')
        retry=true
        continue
      }
      if(!c.preview&&!draft.people.length&&!draft.facts.some(f=>f.proposal||f.invalidChange)){
        await save(doc,accepted(draft));waiting.delete(id);break
      }
      const result=await review(draft,range+' · ≈ '+estimate.toLocaleString('ru-RU')+' входных токенов',[...new Set([...chars(ctx),...state.dir.visible.map(p=>p.subject)])],rows=>save(doc,rows))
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
// Full audits are parked until the request budget is redesigned. No UI entry point.
async function audit(doc){
  if(work||isOpen()||context().isGenerating()) throw Error('Дождитесь окончания генерации.')
  const token=work={}
  clearTimeout(autoTimer)
  try{
    guard(doc)
    const target=analyzer(context(),doc.config,doc.id),model=target.label
    const ctx=context()
    const blocked=await exclusions(ctx,doc.config,doc.state.dir)
    guard(doc)
    const plan=planAudit(doc,ctx.maxContext??ctx.chatCompletionSettings?.openai_max_context,blocked)
    if(!await approveAudit(plan,model)) return
    const changes=new Map()
    let skipped=0
    for(const [i,page] of plan.pages.entries()){
      guard(doc)
      if(context().isGenerating()||analyzer(context(),cfg(),doc.id).key!==target.key||work!==token)
        throw Error('Модель или чат изменились. Проверка остановлена.')
      notify('Проверяю память · '+(i+1)+' из '+plan.pages.length)
      const answer=await analyze(context(),cfg(),doc.id,target,{systemPrompt:page.systemPrompt,prompt:page.prompt})
      guard(doc)
      const result=parseAudit(answer,plan,page)
      skipped+=result.skipped
      for(const c of result.out){
        const ids=c.old.map(r=>r.id).sort()
        changes.set(stamp([c.op,ids,ids.length?null:(c.row.subject||'')+c.row.text]),c)
      }
    }
    const list=[...changes.values()]
    await auditReview(plan,list,skipped,()=>save(doc,prepareAudit(doc,list)))
  }finally{if(work===token) work=null}
}
async function configure(returnToLibrary=false){
  const local=scope()
  const result=await settings(cfg(),context(),local?.id,async value=>{
    const ctx=context()
    if(local&&!same(local.id)) throw Error('Чат сменился. Откройте настройки снова.')
    const before=cfg(),key=local?.id
    const oldSource=provider(ctx,before,key)
    const previous=local&&moduleReady?await read():null
    if(previous) guard(previous)
    ctx.extensionSettings[KEY]=value
    ctx.saveSettingsDebounced()
    clear()
    trace=null
    if(previous&&same(local.id)){
      waiting.delete(local.id)
      indexStatus.delete(local.id)
      const doc={...previous,config:cfg()}
      await applyArchive(doc)
      const source=provider(ctx,doc.config,key)
      // Opening settings must not install a local model or start a paid rebuild.
      if(!source.local&&source.key===oldSource.key&&permitted(oldSource,before,key)&&
         (before.archive!==value.archive||before.sharedChats?.[key]!==value.sharedChats?.[key])) void indexChat(doc).catch(()=>{})
    }
    showStatus()
    schedule()
  },command?.name)
  if(returnToLibrary===true&&local&&same(local.id)&&result!=='dismiss') return openLibrary()
}
async function lookup(doc,query,progress){
  const summaryCheck=progress?[]:undefined
  const pool=vectorPool(doc,summaryCheck)
  let indexed
  const res=await queryVectors(context(),doc.id,doc.config,pool,query,progress?{
    progress,
    onIndex:ids=>{indexed=ids},
    stillAllowed:key=>{
      const p=provider(context(),cfg(),doc.id)
      return same(doc.id)&&doc.epoch===epoch&&p.key===key&&permitted(p,cfg(),doc.id)
    },
  }:undefined)
  if(progress) guard(doc)
  const selected=await collect({pool,query,hits:res.hits,state:doc.state,lines:doc.lines,cfg:doc.config,count:tokenCount})
  if(progress) {
    guard(doc)
    const byId=new Map(summaryCheck.map(e=>[e.id,e]))
    const hits=new Set(res.hits), archive=new Set()
    for(const r of pool){
      if(r.type==='line') archive.add(r.recordId||r.id)
      if(r.type!=='episode') continue
      const ep=byId.get(r.recordId||r.id)
      ep.parts++
      if(indexed) ep.indexed=(ep.indexed||0)+Number(indexed.has(r.id))
      if(hits.has(r.id)) ep.hits++
    }
    for(const row of selected.selected) if(row.type==='episode') byId.get(row.id).selected++
    for(const ep of summaryCheck) ep.omitted=selected.omitted.get(ep.id)||'Нет подходящего совпадения'
    selected.summaryCheck=summaryCheck
    selected.archiveCount=archive.size
  }
  if(same(doc.id)&&doc.epoch===epoch){
    indexStatus.set(doc.id,res.mode.includes('недоступны')?'Последний поиск · ошибка векторов':
      res.mode.includes('смыслу')||res.mode.includes('векторы доступны')?'Последний поиск · векторы доступны':'Последний поиск · по словам')
    showStatus()
  }
  return {...selected,mode:res.mode,notes:res.notes,id:doc.id}
}
async function jump(doc,id){
  if(!same(doc.id)) return
  const no=transcript(context().chat).find(l=>l.id===id)?.no
  if(no==null) return warning('Сообщение изменилось.')
  const el=()=>document.querySelector('#chat .mes[mesid="'+no+'"]')
  if(!el()){
    const top=Number(document.querySelector('#chat .mes[mesid]')?.getAttribute('mesid'))||context().chat.length
    try{await context().executeSlashCommandsWithOptions('/chat-render '+String(Math.max(1,top-no)))}
    catch{return warning('Не удалось загрузить сообщение №'+no+'.')}
  }
  if(!same(doc.id)) return
  const target=el()
  if(!target) return warning('Найдите сообщение №'+no+' в истории.')
  const ep=chapters.get(no)
  if(ep&&context().chat[no]?.storyMemoryHidden){
    opened.add(ep.id)
    paintArchive()
  }
  target.scrollIntoView({block:'center'})
  target.animate?.([{outline:'2px solid #87bf97'},{outline:'2px solid transparent'}],{duration:2000})
}
function vectorLabel(id){
  const source=provider(context(),cfg(),id)
  if(!cfg().vectors) return 'векторы отключены'
  if(!source.available) return 'поиск по словам'
  if(!permitted(source,cfg(),id)) return 'ожидается согласие на векторы'
  return source.label+' · '+(indexStatus.get(id)||'поиск ещё не проверен')
}
async function openLibrary(start='again',episodeId){
  if(work||isOpen()) return
  try{
    let next=start
    do{
      const doc=await read()
      const {state,lines,id}=doc
      if(!saving&&!context().isGenerating()) await applyArchive(doc)
      if(!same(id)) return
      const range=ids=>[...new Set([ids[0],ids.at(-1)])].map(key=>lines[state.pos.get(key)]?.no).join('–')
      const rollback=undoAudit(doc)
      if(!views.has(id)) views.set(id,{})
      const view=views.get(id)
      if(next==='profiles') view.tab='people'
      next=await library({state,lines,view,episodeId:next==='episode'?episodeId:null,undoRevision:rollback.length?()=>save(doc,rollback):null,people:chars(context()),range,save:rows=>save(doc,rows),
        undoCount:doc.undo.length,resetMemory:undo=>save(doc,resetRows(doc,undo),undo?'restore':'clear'),
        trace:trace?.id===id?trace:null,status:()=>vectorLabel(id),jump:key=>jump(doc,key),
        probe:(q,progress)=>{guard(doc);return lookup(doc,q,progress)},reindex:(fn,force=false)=>indexChat(doc,force,fn,true)})
      if(!same(id)||doc.epoch!==epoch) return
    }while(next==='again'||next==='profiles')
    if(next==='settings') await configure(true)
    if(next==='digest') await digest('',false,true)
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
  if(work||!active||!scope()||!cfg().recall||['quiet','impersonate'].includes(type)) return
  const id=scope().id
  try{
    const doc=await read(type==='swipe')
    if(!doc.state.live.length) return
    const removed=archived(doc.state,doc.lines,doc.config)
    const query=doc.lines.filter(l=>!removed.has(l.id)).slice(-(doc.config.depth+1)).map(l=>l.text.slice(-550)).join('\n')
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
  opened.clear()
  views.clear()
  chapters.clear()
  archiveId=null
  paintArchive()
  clearTimeout(autoTimer)
  trace=null
  clear()
  dismiss()
  showStatus()
  refreshArchive()
  // A new branch inherits records but must build its own vector collection.
  if(active&&scope()?.fork&&cfg().vectors) void read().then(d=>indexChat(d)).catch(()=>{})
}
function watch(key,fn){
  const ctx=context(),event=ctx.eventTypes[key]
  if(event){ctx.eventSource.on(event,fn);handlers.push([event,fn])}
}
function attachWand(){
  const menu=document.querySelector('#extensionsMenu')
  if(!menu||!active||wand?.isConnected) return
  menuObserver?.disconnect()
  wand=button(menu,'',()=>openLibrary(),'list-group-item flex-container flexGap5 interactable sm-wand')
  node(wand,'i','','fa-solid fa-book-open extensionsMenuExtensionButton')
  node(wand,'span','StoryMemory')
}
function register(){
  const ctx=context(),parser=ctx.SlashCommandParser
  if(!parser.commands.sm){
    shortcut=ctx.SlashCommand.fromProps({name:'sm',callback:async()=>{await openLibrary();return ''},helpString:'Открыть память текущего чата.'})
    parser.addCommandObject(shortcut)
  }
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
  button(buttons,'Память чата',()=>openLibrary(),'menu_button')
  button(buttons,'Сводка',()=>digest('',false,true),'menu_button')
  button(buttons,'Настройки',()=>configure(),'menu_button')
  const help=node(content,'small')
  register()
  attachWand()
  if(!wand){
    menuObserver=new MutationObserver(attachWand)
    menuObserver.observe(document.body,{childList:true})
  }
  help.textContent=(shortcut?'Память чата — /sm. ':'')+'Диапазон — /'+(command?.name||'memory')+' 1-15. Без номеров — новые сообщения.'
  const install=button(content,'Установить модуль SQLite',setup,'menu_button')
  install.hidden=true
  const current=panel
  moduleReady=false
  void api('status').then(data=>{if(panel===current){moduleReady=true;bulkReset=!!data.bulkReset;showStatus();refreshArchive()}}).catch(()=>{
    if(panel!==current) return
    indicator.textContent='Модуль SQLite недоступен. Проверьте установку.'
    install.hidden=false
  })
  watch('CHAT_CHANGED',switchChat)
  for(const key of ['MESSAGE_EDITED','MESSAGE_DELETED','MESSAGE_SWIPED','GENERATION_ENDED']) watch(key,refreshArchive)
  watch('MORE_MESSAGES_LOADED',paintArchive)
  const container=document.querySelector('#chat')
  if(container){
    observer=new MutationObserver(changes=>{
      const {chat}=context()
      if(changes.some(({target})=>{
        const m=target.matches('.mes[mesid]')&&chat[Number(target.getAttribute('mesid'))]
        return m?.storyMemoryHidden&&!m.is_system
      })) refreshArchive()
    })
    observer.observe(container,{subtree:true,attributes:true,attributeFilter:['is_system']})
  }
  for(const event of ['MESSAGE_RECEIVED','MESSAGE_SENT','MESSAGE_EDITED','MESSAGE_DELETED','MESSAGE_SWIPED','GENERATION_ENDED']) watch(event,schedule)
  document.querySelector('#send_textarea')?.addEventListener('input',schedule)
}
export async function disable(){
  if(!active) return
  observer?.disconnect()
  const ctx=context()
  const restore=scope()&&setHidden(ctx,transcript(ctx.chat),new Set())
  active=false
  switchChat()
  document.querySelector('#send_textarea')?.removeEventListener('input',schedule)
  for(const [event,handler] of handlers.splice(0)) ctx.eventSource.removeListener(event,handler)
  if(command&&ctx.SlashCommandParser.commands[command.name]===command) delete ctx.SlashCommandParser.commands[command.name]
  if(shortcut&&ctx.SlashCommandParser.commands.sm===shortcut) delete ctx.SlashCommandParser.commands.sm
  menuObserver?.disconnect()
  wand?.remove()
  wand=shortcut=command=null
  delete globalThis.storyMemoryRecall
  panel?.remove()
  panel=indicator=null
  if(restore) await ctx.saveMetadata()
}
