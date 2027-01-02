import {sourceIds,titleOf} from './episodes.js'
import {kinds,modes,ops,defaults,fact,accepted,stamp,rangeFor,rebind} from './memory.js'
import {isPerson,normalPerson,names,key,combine,linkFact} from './people.js'
import {actions as auditActions,protectedRow} from './audit.js'
import {profiles,analyzer} from './connections.js'
import {provider} from './vectors.js'

export const node=(parent,tag,txt='',cls='')=>{
  const el=document.createElement(tag)
  el.className=cls
  if(txt!==''&&txt!=null) el.textContent=txt
  if(parent) parent.append(el)
  return el
}
export function button(parent,title,fn,cls=''){
  const b=node(parent,'button',title,cls)
  b.type='button'
  b.onclick=fn
  return b
}
function choose(parent,items,value,change,label){
  const el=node(parent,'select')
  for(const [k,v] of Object.entries(items)) el.add(new Option(v,k))
  el.value=value
  if(label) el.setAttribute('aria-label',label)
  el.onchange=()=>change(el.value)
  return el
}
function field(parent,value,update,title='',rows=0){
  const el=node(parent,rows?'textarea':'input')
  if(rows) el.rows=rows
  el.value=value||''
  el.maxLength=rows?8000:160
  el.placeholder=title
  el.setAttribute('aria-label',title||'Текст')
  el.oninput=()=>update(el.value)
  return el
}
function check(parent,title,value,update) {
  const box=node(parent,'label','','sm-check')
  const el=node(box,'input')
  el.type='checkbox'
  el.checked=!!value
  node(box,'span',title)
  el.onchange=()=>update(el.checked)
  return el
}
function details(parent,title){
  const el=node(parent,'details')
  node(el,'summary',title)
  return el
}
function quantity(parent,title,c,key,min,max,step=1){
  const label=node(parent,'label',title,'sm-quantity')
  const el=node(label,'input')
  el.type='number'
  Object.assign(el,{min,max,step,value:c[key],inputMode:step===1?'numeric':'decimal'})
  el.setAttribute('aria-label',title)
  el.onchange=()=>{
    const n=el.valueAsNumber
    if(Number.isFinite(n)) c[key]=Math.max(min,Math.min(max,step===1?Math.round(n):Math.round(n*100)/100))
    el.value=c[key]
  }
}

// Read the host palette, keeping text opaque on translucent or image-based themes.
function followTheme(d){
  const root=document.documentElement
  const pen=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
  const lum=c=>c.reduce((s,n,i)=>{
    const x=n/255
    return s+[.2126,.7152,.0722][i]*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4)
  },0)
  const ratio=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05)
  const black=[13,16,20], white=[255,255,255]
  const contrast=c=>ratio(black,c)>ratio(white,c)?black:white
  function apply(){
    if(!pen)return
    const style=getComputedStyle(document.body)
    const rgb=(name,fallback)=>{
      const v=style.getPropertyValue('--SmartTheme'+name+'Color').trim()
      if(!v||!CSS.supports('color',v))return fallback
      pen.clearRect(0,0,1,1)
      pen.fillStyle=v
      pen.fillRect(0,0,1,1)
      const pixel=pen.getImageData(0,0,1,1).data
      return pixel[3]?Array.from(pixel.slice(0,3)):fallback
    }
    const paper=rgb('BlurTint',rgb('ChatTint',[248,243,229]))
    const ink=rgb('Body',[51,57,47])
    const text=ratio(ink,paper)>=4.5?ink:contrast(paper)
    const accent=rgb('Underline',[66,95,75])
    const leaf=ratio(accent,paper)>=3?accent:text
    for(const [k,v] of Object.entries({paper,ink:text,leaf,onleaf:contrast(leaf)})){
      d.style.setProperty('--sm-'+k,'rgb('+v.join(',')+')')
    }
    d.style.colorScheme=lum(paper)>.33?'light':'dark'
  }
  apply()
  const observer=new MutationObserver(apply)
  for(const el of [root,document.body]) observer.observe(el,{attributes:true,attributeFilter:['class','style']})
  d.addEventListener('close',()=>observer.disconnect(),{once:true})
}
const errorText=e=>e instanceof Error?e.message:'Возникла ошибка. Повторите действие.'
let current
export const isOpen=()=>!!current
export function dismiss(){current?.close()}

export function popup(title,draw) {
  if(current) return Promise.resolve(null)
  return new Promise(resolve=>{
    const d=current=node(document.body,'dialog','','sm-dialog')
    d.setAttribute('aria-label',title)
    const head=node(d,'header')
    node(head,'h2',title)
    followTheme(d)
    let changed=false,watch=title==='Настройки'||title==='Проверка сводки'
    const dirty=value=>{changed=value}
    const track=value=>{watch=value;changed=false}
    const leave=()=>!changed||confirm('Выйти без сохранения изменений?')
    const close=button(head,'×',()=>{if(leave())finish(null)},'sm-x')
    d.addEventListener('cancel',e=>{if(!leave())e.preventDefault()})
    d.addEventListener('input',()=>{if(watch)dirty(true)})
    d.addEventListener('change',()=>{if(watch)dirty(true)})
    close.setAttribute('aria-label','Закрыть')
    const body=node(d,'div','','sm-body')
    const error=node(d,'div','','sm-error')
    error.setAttribute('role','alert')
    const footer=node(d,'footer')
    let value=null,done=false
    function finish(answer){
      if(done) return
      value=answer
      d.close()
    }
    function cleanup(){
      done=true
      if(current===d) current=undefined
      d.remove()
      resolve(value)
    }
    d.addEventListener('close',cleanup,{once:true})
    function action(text,fn,cls='',host=footer){
      return button(host,text,async e=>{
        error.textContent=''
        const b=e.currentTarget
        b.disabled=true
        try{await fn()}catch(err){error.textContent=errorText(err)}
        finally{b.disabled=false}
      },cls)
    }
    const actions=fn=>{
      button(footer,'Отмена',()=>{if(leave())finish(null)})
      action('Сохранить',fn,'sm-primary')
    }
    try {
      draw({body,footer,error,action,actions,finish,dialog:d,dirty,track,leave,head,close})
      d.showModal()
    } catch(e){cleanup();toastr.error(errorText(e),'StoryMemory')}
  })
}
export function setup(){
  return popup('Установка StoryMemory',({body,finish,footer})=>{
    node(body,'p','Нужен серверный модуль SQLite. Запустите установщик из папки StoryMemory на устройстве с Таверной.')
    node(body,'small','Остановите Таверну в Termux через Ctrl+C. Команда учитывает установку для всех пользователей и в основном профиле.')
    const cmd=field(body,'cd ~/SillyTavern && (p=public/scripts/extensions/third-party/StoryMemory/install.sh; if [ ! -f "$p" ]; then p=data/default-user/extensions/StoryMemory/install.sh; fi; bash "$p") && bash start.sh',()=>{},'Команда для Termux',3)
    cmd.readOnly=true
    button(body,'Скопировать команду',async e=>{
      try{await navigator.clipboard.writeText(cmd.value);e.target.textContent='Скопировано'}
      catch{cmd.focus();cmd.select()}
    })
    node(body,'small','После перезапуска обновите страницу. Используйте только доверенные серверные плагины.')
    button(footer,'Закрыть',()=>finish(null))
  })
}
export function chooseRange(lines,state,command='memory'){
  return popup('Создать сводку',({body,footer,action,finish})=>{
    const last=state.episodes.at(-1)?.sources.at(-1)
    const fresh=lines.slice(last?state.pos.get(last)+1:0)
    const next=fresh.length?fresh:lines.filter(l=>!state.covered.has(l.id))
    if(!next.length){
      node(body,'p','Нет необработанных сообщений.')
      button(footer,'Закрыть',()=>finish(null))
      return
    }
    const group=node(body,'div','','sm-range-input')
    const bounds=['От сообщения','До сообщения'].map((t,i)=>{
      const input=field(node(group,'label',t),String(next.at(i?-1:0).no),()=>render(),t)
      input.inputMode='numeric'
      return input
    })
    const info=node(body,'p')
    const raw=()=>bounds.map(x=>x.value.trim()).join('-')
    function render(){
      try{
        const selected=rangeFor(raw(),lines,state)
        const estimate=Math.ceil(selected.reduce((n,l)=>n+l.text.length,0)/2.5)
        info.textContent=selected.length+' сообщ. · ≈ '+estimate.toLocaleString('ru-RU')+' токенов переписки'
        go.disabled=false
      }catch(e){info.textContent=e.message;go.disabled=true}
    }
    node(body,'small','На следующем шаге проверьте профиль и подтвердите отправку. В чате также работает /'+command+' 1-20.')
    button(footer,'Отмена',()=>finish(null))
    const go=action('Далее',()=>finish(raw()),'sm-primary')
    render()
  })
}
function titleField(body,episode){
  const host=node(body,'label','Название эпизода · до 10 слов')
  const el=field(host,episode.title,v=>episode.title=v,'Название эпизода')
  el.onblur=()=>el.value=episode.title=titleOf(el.value)
}
function sourceEditor(card,row,lines){
  let pending=null
  const numbers=new Map(lines.map(l=>[l.id,l.no]))
  const ids=row.sources.map(id=>numbers.get(id)).filter(n=>n!=null)
  const block=details(card,'Источники · '+(ids.map(n=>'№'+n).join(', ')||'не указаны'))
  const input=field(block,ids.join(', '),v=>{pending=v;preview()},'Номера, например 15, 18, 23–25')
  input.maxLength=4000
  const box=node(block,'div','','sm-grid')
  const preview=()=>{
    box.replaceChildren()
    try{
      const chosen=new Set(sourceIds(input.value,lines))
      const label=lines.filter(l=>chosen.has(l.id)).map(l=>'№'+l.no).join(', ')
      block.querySelector('summary').textContent='Источники · '+(label||'не указаны')
      for(const l of lines) if(chosen.has(l.id)) node(box,'small','№'+l.no+' · '+l.name+' — '+l.text)
    }catch(e){node(box,'small',e.message)}
  }
  block.ontoggle=()=>{if(block.open)preview()}
  return ()=>{
    if(pending===null) return
    row.sources=sourceIds(pending,lines)
    if(row.since&&!row.sources.includes(row.since)) delete row.since
  }
}
export function settings(config,ctx,id,save,command='memory'){
  const c={...config,consents:{...config.consents},sharedChats:{...config.sharedChats},connections:{...config.connections}}
  const original=c.connections[id]||{}
  const own=structuredClone(original)
  const embed={mode:'inherit',threshold:.5,...own.embedding}
  const cache={ollama:{model:'bge-m3:latest',url:''},api:{model:'text-embedding-3-small',api:'openai'}}
  if(cache[embed.mode]) Object.assign(cache[embed.mode],embed)
  const manager=profiles(ctx)
  return popup('Настройки',({body,footer,action,finish,dirty,leave})=>{
    const section=(title,icon,scope)=>{
      const s=node(body,'section','','sm-pref')
      const h=node(s,'h3')
      node(h,'i','','fa-solid fa-'+icon)
      node(h,'span',title)
      if(scope) node(h,'small',scope)
      return s
    }
    function draw(){
      body.replaceChildren()
      if(id){
        const top=section('Подключения','plug','Этот чат')
        const options=new Map([['','Как в чате'],...manager.map(p=>[p.id,p.name])])
        if(own.profile&&!options.has(own.profile)) options.set(own.profile,'Профиль недоступен')
        const profile=node(top,'label','Сводки и факты')
        choose(profile,Object.fromEntries(options),own.profile||'',v=>{own.profile=v;caption()},'Профиль подключения')
        const model=node(top,'small')
        function caption(){
          try{model.textContent=analyzer(ctx,{connections:{[id]:own}},id).label}
          catch{model.textContent='Выберите доступный профиль. Запрос не будет отправлен.'}
        }
        caption()
        if(!manager.length) node(top,'small','Доступные профили появятся после сохранения в менеджере подключений Таверны.')
        const source=node(top,'label','Эмбеддинги для поиска')
        choose(source,{inherit:'Как в Vector Storage',local:'На устройстве Таверны',ollama:'Ollama · свой сервер',api:'Через API'},embed.mode,v=>{
          const threshold=embed.threshold
          for(const k of Object.keys(embed)) delete embed[k]
          Object.assign(embed,cache[v],{mode:v,threshold})
          showSource()
        },'Источник эмбеддингов')
        const panel=node(top,'div','','sm-stack')
        function showSource(){
          panel.replaceChildren()
          const {mode}=embed
          const custom=cache[mode]
          if(mode==='local') node(panel,'small','Встроенная модель на устройстве, где запущена Таверна. В Termux это телефон. Если модель отсутствует, сама Таверна может загрузить её при первом запросе.')
          if(mode==='api'){
            choose(node(panel,'label','Провайдер'),{openai:'OpenAI',openrouter:'OpenRouter'},embed.api,v=>{
              embed.api=custom.api=v
              embed.model=custom.model=v==='openai'?'text-embedding-3-small':'openai/text-embedding-3-small'
              showSource()
            },'Провайдер эмбеддингов')
            node(panel,'small','Используется ключ выбранного сервиса из Таверны. Запросы могут быть платными.')
          }
          if(mode==='ollama') field(node(panel,'label','Адрес Ollama'),embed.url,v=>{embed.url=custom.url=v.trim();permission()},'Адрес Ollama')
          if(custom) field(node(panel,'label','Модель эмбеддингов'),embed.model,v=>{embed.model=custom.model=v.trim();permission()},'Модель эмбеддингов')
          if(mode!=='inherit') quantity(panel,'Порог сходства',embed,'threshold',0,1,.01)
          const consent=node(panel,'div','','sm-stack')
          function permission(){
            own.embedding=embed
            c.connections[id]=own
            const p=provider(ctx,c,id)
            consent.replaceChildren()
            if(mode==='inherit'||!p.available) node(consent,'small',p.label+(p.available?' · порог '+p.threshold.toLocaleString('ru-RU'):''))
            if(!p.available||!(p.external||p.local)) return
            const token=stamp([p.key,id])
            const box=node(consent,'div','','sm-permission')
            check(box,p.local?'Разрешить встроенную модель для этого чата':'Разрешить отправку для этого чата',c.consents[id]===token,v=>{
              if(v)c.consents[id]=token
              else delete c.consents[id]
            })
            if(p.external) node(box,'small','В '+p.label+' уйдут факты, персонажи, сводки, запросы и выбранный архив. Возможна оплата.')
            if(config.consents?.[id]!==token) node(consent,'small','После смены источника откройте «Диагностика» → «Обновить индекс». До индексации доступен поиск по словам.')
          }
          permission()
        }
        showSource()
      }
      const summary=section('Сводки','file-lines','Общие')
      const mode=node(summary,'label','Создавать','sm-quantity')
      choose(mode,{manual:'Вручную',auto:'Автоматически'},c.mode,value=>{c.mode=value;refresh()},'Режим создания сводок')
      const interval=node(summary,'div','','sm-stack')
      function refresh(){
        interval.replaceChildren()
        if(c.mode==='auto'){
          quantity(interval,'Интервал в сообщениях',c,'interval',2,200)
          node(interval,'small','Через 12 секунд паузы предложить сводку. Отправка после подтверждения.')
        }else node(interval,'small','/'+command+' 1-20 для диапазона или /'+command+' для новых сообщений.')
      }
      refresh()
      quantity(summary,'Максимум фактов',c,'maxFacts',1,8)
      const toggle=(host,k,t)=>check(host,t,c[k],v=>{c[k]=v})
      toggle(summary,'preview','Показать перед сохранением')
      toggle(summary,'preselect','Заранее отмечать замены фактов')
      toggle(summary,'detect','Находить новых персонажей')
      toggle(summary,'checkBooks','Сверять с карточкой, персоной и лорбуками')
      node(summary,'small','Изменения прежних фактов всегда можно проверить перед сохранением.')
      const recall=section('Память в ответах','comment','Общие')
      quantity(recall,'Оставлять последних сообщений',c,'keep',0,200)
      quantity(recall,'Бюджет памяти в токенах',c,'budget',50,8000,50)
      toggle(recall,'recall','Добавлять воспоминания к ответам')
      toggle(recall,'last','Всегда включать последнюю сводку')
      if(id){
        check(recall,'Искать по сводкам независимо от знаний',c.sharedChats[id]===true,v=>{
          if(v)c.sharedChats[id]=true
          else delete c.sharedChats[id]
        })
        node(recall,'small','Только для этого чата. Персонаж и векторный поиск могут получить секрет из сводки, даже если факт закрыт.')
      }
      toggle(recall,'notify','Показывать уведомления в чате')
      const search=section('Поиск','magnifying-glass','Общие')
      toggle(search,'vectors','Использовать векторный поиск')
      toggle(search,'archive','Искать в исходных репликах архива')
      quantity(search,'Предыдущих сообщений для поиска',c,'depth',1,12)
      node(search,'small',id?'Источник настраивается сверху. Бюджет ограничивает только вставку StoryMemory.':'Для выбора подключений откройте сохранённый одиночный чат.')
      const prompts=details(body,'Промты')
      for(const [k,t] of [['prompt','Создание сводки'],['titlePrompt','Название эпизода']]){
        const area=details(prompts,t)
        const el=field(area,c[k],v=>c[k]=v,t,k==='prompt'?6:3)
        if(k==='titlePrompt')node(area,'small','До 10 слов, создаётся вместе со сводкой.')
        button(area,'Восстановить промт',()=>{el.value=c[k]=defaults[k];dirty(true)},'sm-link')
      }
      button(body,'Вернуть исходные настройки',()=>{
        if(!confirm('Сбросить общие настройки и выбор подключений этого чата?'))return
        Object.assign(c,defaults,{sharedChats:{...c.sharedChats}})
        if(id){delete c.consents[id];delete c.sharedChats[id]}
        own.profile=''
        Object.assign(embed,{mode:'inherit',threshold:.5})
        dirty(true);draw();body.scrollTop=0
      },'sm-link')
    }
    draw()
    button(footer,'Отмена',()=>{if(leave()) finish(null)})
    action('Сохранить',async()=>{
      if(!c.prompt.trim()||!c.titlePrompt.trim()) throw Error('Заполните промт или восстановите стандартный.')
      if(id){
        if(own.profile)analyzer(ctx,c,id)
        if(embed.mode!=='inherit'){
          const p=provider(ctx,c,id)
          if(!p.available)throw Error(p.label)
          if(p.body.apiUrl) embed.url=p.body.apiUrl
        }else own.embedding={mode:'inherit'}
      }
      await save(c)
      finish(true)
    },'sm-primary')
  })
}
export function approve({range,estimate,prior,model,retry,automatic}){
  return popup(retry?'Повторить анализ?':'Создать сводку?',({body,footer,finish})=>{
    node(body,'p',range+' · ≈ '+estimate.toLocaleString('ru-RU')+' входных токенов')
    node(body,'b',model)
    node(body,'p','В выбранное подключение Таверны уйдут реплики и связанные факты ('+prior.length+'). Запрос может расходовать лимит или деньги.')
    if(prior.length){
      const more=details(body,'Какие прежние факты получит анализатор')
      for(const r of prior) node(more,'p',r.text)
    }
    if(automatic) node(body,'small','При отмене автоматические предложения приостановятся до следующей ручной сводки или изменения настроек.')
    button(footer,'Отмена',()=>finish(null))
    button(footer,retry?'Перегенерировать':'Создать сводку',()=>finish(true),'sm-primary')
  })
}
function factEditor(host,r,people,lines,remove) {
  const card=node(host,'section','','sm-fact')
  if(r.proposal){
    node(card,'b','Было')
    node(card,'p',r.proposal.old)
    node(card,'b','Стало · '+ops[r.proposal.op])
  }
  const top=node(card,'div','','sm-row')
  const knowledgeChanged=()=>{if(r.proposal) r.explicitKnowledge=true}
  field(top,r.text,v=>{r.text=v},'Текст факта',3)
  if(remove) button(top,'×',()=>{remove();card.remove()},'sm-x').setAttribute('aria-label','Удалить факт')
  const meta=node(card,'div','','sm-meta')
  const knows=details(meta,'')
  const list=node(knows,'div','','sm-grid')
  const nameSet=new Set([...people,...(r.known||[]).map(k=>k.name)].filter(Boolean))
  const render=()=>{
    list.replaceChildren()
    const visible=r.known?.filter(k=>!['not_known','unknown'].includes(k.mode)).map(k=>k.name)
    knows.querySelector('summary').textContent=r.known?'Знают · '+(visible.join(', ')||'никто'):'Без ограничения знаний'
    check(list,'Без ограничения знаний',!r.known,v=>{r.known=v?null:[];knowledgeChanged();render()})
    if(!r.known) return
    for(const name of nameSet) {
      const row=node(list,'label',name)
      const person=r.known.find(k=>k.name===name)
      choose(row,modes,person?.mode||'unknown',mode=>{
        r.known=r.known.filter(k=>k.name!==name)
        r.known.push({name,mode})
        knowledgeChanged();render()
      },'Знания · '+name)
    }
    const adding=node(list,'div','','sm-row')
    const name=field(adding,'',()=>{},'Имя персонажа')
    name.maxLength=120
    button(adding,'+',()=>{
      if(name.value.trim()){nameSet.add(name.value.trim());render()}
    })
  }
  const type=choose(meta,kinds,r.kind,v=>{
    r.kind=v
    if(v==='secret'&&!r.known){r.known=[];render()}
  },'Тип факта')
  meta.prepend(type)
  render()
  const props=details(card,'О ком и какое свойство')
  field(props,r.subject,v=>{r.subject=v},'О ком или о чём')
  field(props,r.property,v=>{r.property=v},'Например, рост или место работы')
  if(r.invalidChange) node(card,'small','Замена без подтверждающей цитаты или прежней записи. Этот факт будет пропущен.','sm-danger')
  if(r.proposal){
    const p=r.proposal, note=node(card,'div','','sm-change')
    const no=lines.find(l=>l.id===p.evidence)?.no
    node(note,'small',(no==null?'Основание':'№'+no)+' · «'+p.quote+'»')
    check(note,'Применить изменение прежней записи',p.accept,v=>{p.accept=v})
    node(note,'small','Снимите отметку, чтобы оставить прежний факт и пропустить замену.')
  }
  if(r.op) node(card,'small','Связь с прежней записью · '+(ops[r.op]||auditActions[r.op]))
  return sourceEditor(card,r,lines)
}
function personFields(card,row){
  field(card,row.subject,v=>row.subject=v,'Имя').maxLength=120
  field(card,row.aliases.join(', '),v=>row.aliases=v.split(',').map(s=>s.trim()).filter(Boolean),'Псевдонимы через запятую').maxLength=1200
  field(card,row.text,v=>row.text=v,'Кратко о персонаже, без секретов',3).maxLength=600
}
function proposedPeople(body,draft,dirty){
  const block=details(body,'Новые персонажи · '+draft.people.length)
  block.open=draft.people.length>0
  node(block,'small','Выберите, кого добавить. Оставьте в описании только общедоступные сведения. Пропущенных можно предложить снова.')
  const cards=node(block,'div','','sm-grid')
  const attach=item=>{
    const card=node(cards,'section')
    personFields(card,item.row)
    const options={skip:'Пропустить',add:'Добавить',ignore:'Больше не предлагать'}
    for(const p of draft.directory.visible) options[p.id]='Это '+p.subject+' · добавить псевдоним'
    choose(card,options,item.action,v=>item.action=v,'Что сделать с персонажем')
  }
  draft.people.forEach(attach)
  button(block,'+ Персонаж',()=>{
    const item={row:{...fact(),kind:'person',aliases:[]},action:'add'}
    dirty(true);draft.people.push(item);attach(item)
    cards.lastElementChild.querySelector('input').focus()
  })
}
export function review(draft,range,people,save){
  return popup('Проверка сводки',({body,footer,action,actions,finish,dirty,leave})=>{
    node(body,'small',range)
    titleField(body,draft.episode)
    const label=node(body,'label','Сводка')
    field(label,draft.episode.text,v=>{draft.episode.text=v},'Сводка',5)
    const fresh=details(body,'Новые факты'),updates=details(body,'Изменения фактов')
    fresh.open=updates.open=true
    const change=f=>f.proposal||f.invalidChange
    const count=()=>{
      const n=draft.facts.filter(change).length
      fresh.querySelector('summary').textContent='Новые факты · '+(draft.facts.length-n)
      updates.querySelector('summary').textContent='Изменения фактов · '+n
      updates.hidden=!n
    }
    const cards=node(fresh,'div','','sm-grid'),changes=node(updates,'div','','sm-grid')
    const updateSources=new Map()
    const attach=f=>updateSources.set(f,factEditor(change(f)?changes:cards,f,people,draft.lines,()=>{
      dirty(true);draft.facts.splice(draft.facts.indexOf(f),1)
      count()
    }))
    draft.facts.forEach(attach)
    count()
    button(fresh,'+ Добавить факт',()=>{
      dirty(true)
      const f={...fact(),batch:draft.episode.id}
      draft.facts.push(f)
      attach(f);count()
      cards.lastElementChild.querySelector('textarea').focus()
    })
    proposedPeople(body,draft,dirty)
    button(footer,'Перегенерировать',()=>{if(leave())finish('retry')},'sm-left')
    actions(async()=>{
      for(const f of draft.facts) if(!f.invalidChange&&(!f.proposal||f.proposal.accept)) updateSources.get(f)()
      await save(accepted(draft))
      finish('saved')
    })
  })
}

export function approveAudit(plan,model){
  return popup('Обновить факты?',({body,footer,finish})=>{
    node(body,'b',model)
    node(body,'p','Запросов · '+plan.pages.length+'   ≈ '+plan.estimate.toLocaleString('ru-RU')+' входных токенов')
    node(body,'p','Анализатор получит активные факты и персонажей ('+plan.rows.length+'), сводки ('+plan.summaryCount+') и переписку с архивом ('+plan.lines.length+' реплик). Расходуется лимит или деньги.')
    node(body,'small','При разбиении на части модель может пропустить связи между ними. Проверка не меняет память до вашего подтверждения.')
    button(footer,'Отмена',()=>finish(null))
    button(footer,'Проверить',()=>finish(true),'sm-primary')
  })
}
export function auditReview(plan,changes,skipped,save){
  return popup('Проверка памяти',({body,footer,finish,action})=>{
    node(body,'b','Предложений · '+changes.length+'   Проверено записей · '+plan.rows.length)
    if(skipped) node(body,'small','Пропущено неподтверждённых предложений · '+skipped)
    if(changes.length) node(body,'small','Отметьте нужные изменения. До следующей правки памяти ревизию можно отменить.')
    else node(body,'p','Нет подтверждённых изменений.')
    const touched=new Set(changes.flatMap(c=>c.old))
    for(const c of changes){
      const section=node(body,'section')
      check(section,auditActions[c.op],false,v=>c.accept=v)
      if(c.old.some(protectedRow)) node(section,'b','Ручная или закреплённая запись')
      for(const r of c.old) node(section,'p',(isPerson(r)?r.subject+' · ':'')+r.text)
      if(!['wrong','past'].includes(c.op)){
        node(section,'small','Предложение')
        if(isPerson(c.row)) personFields(section,c.row)
        else {
          field(section,c.row.text,v=>c.row.text=v,'Новый текст',3)
          if(c.row.known) node(section,'small',c.row.known.map(k=>k.name+' — '+modes[k.mode]).join(', ')||'Никто не знает')
        }
      }
      node(section,'small',c.why)
      if(c.source){
        const source=details(section,'№'+c.source.no+' · «'+c.quote+'»')
        node(source,'p',c.source.name+' · '+c.source.text)
      }
    }
    const rest=details(body,'Без предложений · '+(plan.rows.length-touched.size))
    for(const r of plan.rows) if(!touched.has(r)) node(rest,'p',r.text)
    button(footer,'Закрыть',()=>finish(null))
    if(changes.length) action('Применить выбранные',async()=>{
      if(changes.some(c=>c.accept&&c.old.some(protectedRow))&&!confirm('Изменить отмеченные ручные или закреплённые записи?')) return
      await save()
      finish(true)
    },'sm-primary')
  })
}
export function library({state,episodeId,undoRevision,view={},lines,people,save,jump,range,trace,status,reindex,probe,resetMemory,undoCount}){
  return popup('Память чата',({body,footer,action,finish,error,dialog,track,leave,head,close})=>{
    const dir=state.dir
    const history=new Map(state.records.map(r=>[r.id,r]))
    function showHistory(card,row){
      const seen=new Set([row.id]),queue=[row]
      let box
      while(queue.length){
        const r=queue.shift()
        for(const id of [r.target,...(r.also||[])]){
          const old=history.get(id)
          if(!old||seen.has(id)) continue
          seen.add(id)
          box??=details(card,'История изменений')
          const no=lines[state.pos.get(r.evidence||r.since)]?.no
          node(box,'b',(no==null?'':'№'+no+' · ')+(auditActions[r.op]||ops[r.op]||'Изменение'))
          node(box,'p',old.text)
          sourceLinks(box,old)
          if(old.known) node(box,'small',old.known.map(k=>k.name+' — '+modes[k.mode]).join(', ')||'Никто не знал')
          queue.push(old)
        }
      }
    }
    const peopleSet=new Set([...people,...dir.visible.map(p=>p.subject)])
    const records=state.records.filter(r=>!isPerson(r))
    const facts=records.filter(r=>r.type==='fact')
    const episodes=records.filter(r=>r.type==='episode')
    for(const r of records) for(const k of r.known||[]) peopleSet.add(k.name)
    const nameList=[...peopleSet]
    const normal=s=>key(s).replace(/[№#]/g,'')
    const searchText=new Map(state.records.map(r=>[r.id,normal([r.subject,r.title,r.text,r.property,
      kinds[r.kind],...(r.aliases||[]),...r.sources.map(id=>lines[state.pos.get(id)]?.no)].join(' '))]))
    const past=r=>r.past||state.ended.has(r.id)
    const off=r=>r.off||history.get(r.batch)?.off
    const statusOf=r=>state.stale.has(r.id)?'На проверке':r.wrong?'Ошибочный':off(r)?'Отключено':
      past(r)?(['reveal','refine','merge'].includes(state.successor.get(r.id)?.op)?'Прежняя версия':'В прошлом'):''
    const knows=r=>r.known?r.known.map(k=>(dir.resolve(k.name,k.personId)?.subject||k.name)+' — '+modes[k.mode]+
      (state.pos.has(k.since)?' с №'+lines[state.pos.get(k.since)].no:'')).join(', ')||'Никто не знает':'Без ограничения знаний'
    const sourceNo=r=>r.sources.map(id=>lines[state.pos.get(id)]?.no).filter(n=>n!=null).map(n=>'№'+n).join(', ')
    const episodeNo=r=>state.stale.has(r.id)?r.originalRange?.join('–')||'?':range(r.sources)
    const nav=node(dialog,'div','','sm-nav')
    dialog.insertBefore(nav,body)
    const gear=button(head,'',()=>finish('settings'),'sm-icon')
    gear.textContent='⚙︎'
    gear.setAttribute('aria-label','Настройки')
    head.insertBefore(gear,close)
    const heading=dialog.querySelector('h2')
    const reset=(title,editing=false)=>{
      body.onscroll=null
      track(editing)
      heading.textContent=title
      dialog.setAttribute('aria-label',title)
      gear.hidden=true
      nav.replaceChildren()
      body.replaceChildren()
      body.scrollTop=0
      footer.replaceChildren()
      error.textContent=''
    }
    const back=fn=>button(footer,'Назад',()=>{if(leave()) fn()},'sm-left')
    view.tab??='facts'
    view.q??=''
    view.filter??='current'
    view.limit??=40
    view.y??=0
    const actionsFor=(host,r)=>{
      const change=async patch=>{
        await save([{...r,...patch}])
        finish('again')
      }
      action(r.pin?'Открепить':'Закрепить',()=>change({pin:!r.pin}),'',host)
      if(!state.ended.has(r.id)&&!r.wrong&&!r.until)
        action(r.past?'Вернуть из прошлого':'В прошлое',()=>change({past:!r.past}),'',host)
      action(r.off?'Включить':'Отключить',()=>change({off:!r.off}),'',host)
      action('Удалить',async()=>{if(confirm('Удалить факт из памяти?'))await change({deleted:true})},'sm-danger',host)
    }
    function factView(r,returnTo=draw){
      reset('Факт')
      const redraw=()=>factView(r,returnTo)
      const card=node(body,'section','','sm-fact')
      node(card,'b',[r.subject,kinds[r.kind],r.property].filter(Boolean).join(' · '))
      node(card,'small',[r.pin?'Закреплено':'',statusOf(r)||'Актуально'].filter(Boolean).join(' · '))
      node(card,'p',r.text)
      const successor=state.successor.get(r.id)
      const since=lines[state.pos.get(r.since)]?.no
      const until=lines[state.pos.get(r.until||(['reveal','refine','merge'].includes(successor?.op)?null:successor?.since))]?.no
      if(since!=null||until!=null) node(card,'small',[since!=null?'С №'+since:'',until!=null?'до №'+until:''].filter(Boolean).join(' '))
      node(card,'small',knows(r))
      sourceLinks(card,r)
      showHistory(card,r)
      const ep=history.get(r.batch)
      if(ep) button(body,(ep.title||'Эпизод')+' · №'+episodeNo(ep),()=>episodeView(ep,draw),'sm-link')
      const tools=details(body,'Быстрые действия')
      actionsFor(node(tools,'div','','sm-actions'),r)
      back(returnTo)
      button(footer,'Изменить',()=>edit(r,false,redraw),'sm-primary')
    }
    function factCard(host,r,returnTo){
      const card=node(host,'section','','sm-card')
      const open=button(card,'',()=>factView(r,returnTo),'sm-card-open')
      node(open,'small',[statusOf(r),r.pin?'Закреплено':'',r.subject,kinds[r.kind],sourceNo(r)].filter(Boolean).join(' · '),'sm-one')
      node(open,'span',r.text,'sm-clip')
      if(r.known)node(open,'small',knows(r),'sm-one')
      const menu=details(card,'⋯')
      menu.querySelector('summary').setAttribute('aria-label','Действия с фактом')
      menu.ontoggle=()=>{
        if(!menu.open||menu.childElementCount>1)return
        const actions=node(menu,'div','','sm-actions')
        button(actions,'Изменить',()=>edit(r,false,returnTo))
        actionsFor(actions,r)
      }
    }
    function personView(p,mode='about',y=0){
      reset(p.subject)
      const reopen=()=>personView(p,mode,y)
      const info=node(body,'section')
      if(p.aliases?.length)node(info,'small',p.aliases.join(', '))
      if(p.text!==p.subject)node(info,'p',p.text)
      const no=lines[state.pos.get(p.firstId)]?.no
      if(no!=null)node(info,'small','Первое появление · №'+no)
      if(statusOf(p))node(info,'small',statusOf(p))
      const tabs=node(body,'div','','sm-tabs sm-duo')
      for(const [k,title] of [['about','О персонаже'],['knows','Что знает']])
        button(tabs,title,()=>personView(p,k),mode===k?'sm-primary':'')
      const found=facts.filter(r=>mode==='about'?dir.about(r).includes(p.id):
        !r.known||r.known.some(k=>dir.resolve(k.name,k.personId)===p&&!['not_known','unknown'].includes(k.mode)))
      const groups=new Map()
      for(const r of found){
        const label=statusOf(r)||kinds[r.kind]||'Другое'
        if(!groups.has(label))groups.set(label,[])
        groups.get(label).push(r)
      }
      if(!found.length)node(body,'p','Нет подходящих фактов.','sm-empty')
      for(const [label,items] of groups){
        const block=details(body,label+' · '+items.length)
        block.open=!statusOf(items[0])
        const host=node(block,'div','','sm-grid')
        for(const row of items)factCard(host,row,reopen)
      }
      body.scrollTop=y
      body.onscroll=()=>{y=body.scrollTop}
      back(draw)
      button(footer,'Изменить',()=>editProfile(p,false,reopen),'sm-primary')
    }
    function editProfile(original,fresh=false,returnTo=draw){
      reset(fresh?'Добавить персонажа':'Изменить персонажа',true)
      const row=structuredClone(original)
      personFields(body,row)
      node(body,'small','Описание может попадать в ответы. Для секретов используйте факты с ограничениями знаний.')
      let merge=''
      const others=dir.visible.filter(r=>r.id!==row.id)
      if(!fresh&&others.length){
        choose(body,Object.fromEntries([['','Объединить с…'],...others.map(r=>[r.id,r.subject])]),'',v=>merge=v,'Объединить с персонажем')
        node(body,'small','При объединении сохранятся описание открытой карточки, все имена и связи обеих карточек.')
      }
      if(!fresh) action('Удалить',async()=>{
        if(!confirm('Удалить карточку? Факты останутся.')) return
        await save([{...original,deleted:true}])
        finish('profiles')
      },'sm-danger sm-left')
      back(returnTo)
      action('Сохранить',async()=>{
        const other=others.find(p=>p.id===merge)
        if(other&&!confirm('Объединить с «'+other.subject+'»?')) return
        if(!fresh&&key(row.subject)!==key(original.subject)) row.aliases.push(original.subject)
        const next=normalPerson(other?combine(row,other):row,dir.people.filter(p=>p!==other))
        await save(other?[next,{...other,deleted:true}]:[next])
        finish('profiles')
      },'sm-primary')
    }
    const edit=(original,fresh=false,returnTo=draw)=>{
      reset(fresh?'Добавить факт':'Изменить запись',true)
      const row=structuredClone(original)
      let updateSources
      if(row.type==='episode'){
        titleField(body,row)
        field(body,row.text,v=>row.text=v,'Сводка',8)
      }else updateSources=factEditor(body,row,nameList,lines)
      if(row.quote) node(body,'small','Основание — «'+row.quote+'»')
      if(row.needsSource) node(body,'small','После правки сводки нужно заново указать источники.')
      for(const key of ['until','evidence']){
        if(!row[key]||state.pos.has(row[key])) continue
        const caption=key==='until'?'Основание для отметки «В прошлом» или «Ошибочный»':'Основание изменения'
        node(body,'small',caption+' изменилось. Укажите номер подтверждающей реплики.')
        field(body,'',v=>{
          const l=lines.find(l=>/^\d+$/.test(v.trim())&&l.no===Number(v))
          row[key]=l?.id||original[key]
        },'Номер реплики')
      }
      check(body,'Закрепить',row.pin,v=>row.pin=v)
      check(body,'Отключить',row.off,v=>row.off=v)
      if(row.type==='fact'){
        check(body,'В прошлом',row.past,v=>row.past=v)
        check(body,'Ошибочный факт',row.wrong,v=>row.wrong=v)
      }
      if(!fresh) action('Удалить',async()=>{
        const msg=row.type==='episode'?'Удалить сводку и её факты? Реплики вернутся в прямую историю.':'Удалить факт из активной памяти?'
        if(!confirm(msg)) return
        const batch=records.filter(f=>f.batch===row.id)
        await save([row,...batch].map(r=>({...r,deleted:true})))
        finish('again')
      },'sm-danger sm-left')
      back(returnTo)
      action('Сохранить',async()=>{
        if(!row.text.trim()) throw Error('Заполните текст записи.')
        updateSources?.()
        if(row.type==='episode') row.title=titleOf(row.title)
        if(row.type==='fact'&&original.needsSource){
          if(!row.sources.length) throw Error('Укажите подтверждающие сообщения или удалите этот факт.')
          delete row.needsSource
        }
        if(row.type==='fact'&&row.target&&row.quote&&!row.evidence&&!row.sources.some(id=>lines[state.pos.get(id)]?.text.includes(row.quote))){
          throw Error('Для замены нужен источник с подтверждающей цитатой.')
        }
        if(row.until&&!state.pos.has(row.until)&&!row.past&&!row.wrong) delete row.until
        if((row.evidence&&!state.pos.has(row.evidence))||(row.until&&!state.pos.has(row.until)))
          throw Error('Укажите действующий номер реплики или отмените изменение.')
        if(row.evidence&&row.evidence!==original.evidence){
          if(row.quote&&!lines[state.pos.get(row.evidence)].text.includes(row.quote)) throw Error('В этой реплике нет подтверждающей цитаты.')
          for(const k of row.known||[]) if(k.since===original.evidence) k.since=row.evidence
        }
        await save([linkFact(row,dir)])
        finish('again')
      },'sm-primary')
    }
    function report(container,res){
      container.classList.add('sm-report')
      container.replaceChildren()
      if(!res){node(container,'small','Пока нет данных о запросе в этой вкладке.');return}
      node(container,'small',res.mode+' · ≈ '+res.tokens+' токенов · скрыто из запроса '+res.removed.size)
      for(const line of res.notes||[]) node(container,'small',line)
      if(res.summaryCheck?.length){
        const excluded=res.summaryCheck.filter(ep=>ep.reason&&!ep.onlyArchive)
        node(container,'small','Доступно сводок · '+(res.summaryCheck.length-excluded.length)+' из '+res.summaryCheck.length+
          ' · реплик архива · '+res.archiveCount)
        if(excluded.some(ep=>ep.canShare)) node(container,'small','Часть сводок скрыта из-за фактов. Проверьте настройку «Искать по сводкам независимо от знаний» в этом чате.')
        const box=details(container,'Разбор по сводкам')
        for(const ep of res.summaryCheck){
          const record=history.get(ep.id)
          if(!record) continue
          node(box,'b','№'+(range(record.sources)||record.originalRange?.join('–')||'?')+' · '+(record.title||'Сводка'))
          if(ep.reason&&!ep.onlyArchive) node(box,'small','Исключена · '+ep.reason)
          else{
            node(box,'small',(ep.indexed==null?'Фрагментов · '+ep.parts:'В индексе · '+ep.indexed+' из '+ep.parts)+' · по смыслу · '+ep.hits+' · выбрано · '+ep.selected)
            if(ep.onlyArchive) node(box,'small','Исходные реплики закрыты · '+ep.reason)
            if(!ep.selected) node(box,'small',ep.omitted)
          }
        }
      }
      if(res.skipped) node(container,'small','Не поместилось в бюджет · '+res.skipped)
      for(const row of res.selected){
        const record=history.get(row.id)
        const source=row.type==='line'?[row.id]:record?.sources
        const title=row.type==='episode'?record?.title||'Сводка':row.type==='line'?'Реплика':isPerson(record||{})?'Персонаж':'Факт'
        node(container,'b',[title,source?.length?'№'+range(source):'',row.reason,row.rank?'место в поиске · '+row.rank:''].filter(Boolean).join(' · '))
        node(container,'p',row.text)
      }
      if(!res.selected.length) node(container,'p','Подходящие записи не найдены.')
    }
    function checkSources(episode){
      reset('Проверить сводку',true)
      node(body,'p',episode.text)
      const facts=records.filter(r=>r.batch===episode.id)
      for(const row of facts) node(body,'small','• '+row.text)
      node(body,'small','Исходные реплики изменились или отсутствуют в этой ветке. Укажите актуальные номера, затем сверьте текст сводки и факты. Запрос к модели не нужен.')
      let raw=episode.originalRange?.join('-')||''
      const preview=node(body,'details')
      const input=field(body,raw,v=>{raw=v;show()},'Диапазон, например 1-20')
      body.insertBefore(input,preview)
      const show=()=>{
        preview.replaceChildren()
        try{
          if(!raw.trim()) throw Error('Введите диапазон.')
          const selected=rangeFor(raw,lines,state)
          node(preview,'summary','Показать реплики · '+selected.length)
          for(const l of selected) node(preview,'p','№'+l.no+' · '+l.name+' — '+l.text)
        }catch(e){node(preview,'summary',e.message)}
      }
      show()
      node(body,'small','После подтверждения сводка и связанные факты снова смогут участвовать в ответах. Факты, потерявшие все источники или подтверждение замены, останутся на проверке.')
      button(footer,'Назад',draw)
      action('Привязать к репликам',async()=>{
        if(!raw.trim()) throw Error('Укажите диапазон.')
        const selected=rangeFor(raw,lines,state)
        if(!confirm('Сводка и факты соответствуют сообщениям №'+selected[0].no+'–'+selected.at(-1).no+'?')) return
        await save(rebind(state,episode,selected))
        finish('again')
      },'sm-primary')
    }
    function confirmReset(undo){
      reset(undo?'Вернуть память?':'Очистить память чата?')
      if(undo) node(body,'p','Будет восстановлено записей — '+undoCount+'. Обработанные сообщения снова свернутся согласно настройкам.')
      else{
        const manual=facts.filter(r=>!r.batch&&!r.audit).length
        node(body,'b','Сводок — '+episodes.length+' · фактов — '+facts.length+', из них ручных — '+manual+
          ' · записей о персонажах — '+state.records.filter(isPerson).length)
        node(body,'p','Из памяти текущего чата исчезнут все записи, включая закреплённые, отключённые и требующие проверки. Реплики из архива вернутся в переписку.')
        node(body,'small','Другие чаты и ветки сохранятся. Вы сможете отменить очистку до следующего изменения памяти. История версий останется в локальной базе.')
      }
      button(footer,'Отмена',draw)
      action(undo?'Восстановить':'Да, очистить всё',async()=>{
        await resetMemory(undo)
        finish('again')
      },undo?'sm-primary':'sm-danger')
    }
    function diagnostics(){
      reset('Диагностика')
      node(body,'small','Обработано '+state.covered.size+' из '+lines.length+' · '+status())
      const last=details(body,'Что попало в последний запрос')
      report(node(last,'div'),trace)
      const searchTest=details(body,'Проверить поиск и индекс')
      const input=field(searchTest,'',()=>{},'Пробная реплика',2)
      const result=node(searchTest,'div')
      const actions=node(searchTest,'div','','sm-row')
      action('Проверить поиск',async()=>{
        if(!input.value.trim()) throw Error('Введите пробную реплику.')
        result.setAttribute('aria-live','polite')
        result.textContent='Проверяю поиск…'
        try{report(result,await probe(input.value,message=>result.textContent=message))}
        catch(e){result.textContent='Проверка остановлена.';throw e}
      },'',actions)
      action('Обновить индекс',async()=>{
        if(!confirm('Добавить отсутствующие фрагменты? Выбранный источник получит тексты. Возможна оплата.'))return
        await reindex((n,total)=>result.textContent='Обработано '+n+' из '+total)
        result.textContent='Индекс готов'
      },'',actions)
      action('Перестроить индекс',async()=>{
        if(!confirm('Пересоздать индекс этой ветки с нуля? Повторная обработка данных может быть платной.'))return
        await reindex((n,total)=>result.textContent='Обработано '+n+' из '+total,true)
        result.textContent='Индекс готов'
      },'sm-link',actions)
      node(searchTest,'small','Без генерации ответа. Если вы разрешили внешний поиск, текст отправится выбранному сервису.')
      searchTest.open=true
      back(draw)
    }
    function sourceLinks(card,row){
      if(!row.sources.length)node(card,'small','Источник не указан')
      const link=(id,label='Источник · ' )=>{
        const l=lines[state.pos.get(id)]
        if(!l){node(card,'small','Реплика изменилась');return}
        const block=details(card,label+'№'+l.no+' · '+l.name)
        block.ontoggle=()=>{
          if(!block.open||block.childElementCount>1)return
          node(block,'p',l.text)
          button(block,'Перейти к №'+l.no,()=>{finish(null);void jump(id)},'sm-link')
        }
      }
      for(const id of row.sources)link(id)
      if(row.evidence&&!row.sources.includes(row.evidence))link(row.evidence,'Изменение · ')
      if(row.until)link(row.until,'Основание · ')
    }
    function episodeView(ep,returnTo=draw,y=0){
      reset(ep.title||'Эпизод')
      const reopen=()=>episodeView(ep,returnTo,y)
      node(body,'small',[statusOf(ep),'Сводка · №'+episodeNo(ep)].filter(Boolean).join(' · '))
      node(body,'p',ep.text)
      if(state.stale.has(ep.id))button(body,'Проверить источники',()=>checkSources(ep),'sm-link')
      else button(body,'Перейти к №'+episodeNo(ep),()=>{finish(null);void jump(ep.sources[0])},'sm-link')
      const batch=facts.filter(r=>r.batch===ep.id)
      node(body,'b','Факты эпизода · '+batch.length)
      for(const r of batch)factCard(body,r,reopen)
      body.scrollTop=y
      body.onscroll=()=>{y=body.scrollTop}
      back(returnTo)
      button(footer,'Изменить сводку',()=>edit(ep,false,reopen),'sm-primary')
    }
    function manage(){
      reset('Управление памятью')
      node(body,'small','Действия относятся только к текущей ветке.')
      if(undoRevision) action('Отменить ревизию',async()=>{
        if(!confirm('Вернуть память к состоянию перед последней ревизией?'))return
        await undoRevision();finish('again')
      },'',body)
      if(undoCount)button(body,'Отменить очистку',()=>confirmReset(true))
      if(state.records.length)button(body,'Очистить всю память чата',()=>confirmReset(false),'sm-danger')
      else if(!undoCount)node(body,'p','Память пока пуста.')
      back(draw)
    }
    function draw(){
      reset('StoryMemory')
      gear.hidden=false
      const tab=view.tab
      const catalog=tab==='episodes'?episodes:tab==='people'?dir.visible:facts
      const summary=node(nav,'div','','sm-counts')
      node(summary,'small','Эпизоды · '+episodes.length+'   Факты · '+facts.length+'   Герои · '+dir.visible.length)
      const more=button(summary,'⋯',manage,'sm-icon')
      more.setAttribute('aria-label','Управление памятью')
      const tabs=node(nav,'div','','sm-tabs')
      for(const [k,title] of [['facts','Факты'],['episodes','Эпизоды'],['people','Персонажи']]){
        const b=button(tabs,title,()=>{
          if(k===tab)return
          Object.assign(view,{tab:k,q:'',filter:'current',person:'',limit:40,y:0})
          draw()
        },k===tab?'sm-primary':'')
        b.setAttribute('aria-pressed',String(k===tab))
      }
      const search=node(nav,'div','','sm-search')
      const refresh=()=>{view.limit=40;view.y=body.scrollTop=0;render()}
      const input=field(search,view.q,v=>{view.q=v;refresh()},tab==='people'?'Имя или описание':'Текст или № сообщения')
      input.type='search'
      const filters=details(body,'Фильтры')
      const options={current:'Актуальные',all:'Все записи',stale:'На проверке',pin:'Закреплённые',off:'Отключённые'}
      if(tab==='facts') Object.assign(options,{past:'В прошлом',wrong:'Ошибочные'})
      if(tab==='people') Object.assign(options,{ignored:'Не предлагать'})
      const controls=node(filters,'div','','sm-stack')
      const updateLabel=()=>{filters.querySelector('summary').textContent=['Фильтры',view.filter==='current'?'':options[view.filter],view.person].filter(Boolean).join(' · ')}
      choose(controls,options,view.filter,v=>{view.filter=v;updateLabel();refresh()},'Фильтр записей')
      if(tab==='facts')choose(controls,Object.fromEntries([['','Все персонажи'],...nameList.map(n=>[n,n])]),view.person||'',v=>{view.person=v;updateLabel();refresh()},'Чьи знания показать')
      updateLabel()
      if(state.stale.size){
        const note=node(body,'div','','sm-change')
        node(note,'small','Изменились источники · '+state.stale.size+' записей на проверке')
        button(note,'Показать',()=>{
          const r=state.records.find(r=>state.stale.has(r.id))
          Object.assign(view,{tab:r.type==='episode'?'episodes':isPerson(r)?'people':'facts',filter:'stale',q:'',person:'',y:0})
          draw()
        },'sm-link')
      }
      const box=node(body,'div','','sm-grid')
      function render(){
        box.replaceChildren()
        const numbers=Array.from(view.q.matchAll(/[№#]\s*(\d+)/g),m=>Number(m[1]))
        const terms=normal(view.q.replace(/[№#]\s*\d+/g,' ')).split(/\s+/).filter(Boolean)
        const filter=view.filter
        const base=tab==='people'&&filter!=='current'?state.records.filter(isPerson):catalog
        const found=base.filter(r=>{
          if(view.person&&r.known&&!r.known.some(k=>(key(k.name)===key(view.person)||
            (dir.resolve(view.person)&&dir.resolve(view.person)===dir.resolve(k.name,k.personId)))&&!['unknown','not_known'].includes(k.mode)))return false
          if(!numbers.every(no=>r.sources.some(id=>lines[state.pos.get(id)]?.no===no)))return false
          if(!terms.every(w=>searchText.get(r.id).includes(w)))return false
          if(filter==='all')return true
          if(filter==='current')return !r.ignored&&!r.wrong&&!past(r)&&!off(r)&&!state.stale.has(r.id)
          if(filter==='off')return !!off(r)
          if(filter==='past')return past(r)
          if(filter==='stale')return state.stale.has(r.id)
          return !!r[filter]
        }).sort((a,b)=>tab==='episodes'?(state.pos.get(b.sources.at(-1))??-1)-(state.pos.get(a.sources.at(-1))??-1):
          Number(!!b.pin)-Number(!!a.pin)||b.time-a.time)
        if(!found.length)node(box,'p',base.length?'Нет совпадений. Проверьте поиск и фильтры.':
          tab==='people'?'Персонажей можно добавить вручную или при проверке сводки.':'Создайте сводку или добавьте факт.','sm-empty')
        for(const row of found.slice(0,view.limit)){
          if(tab==='facts'){factCard(box,row,draw);continue}
          if(row.ignored){
            const card=node(box,'section')
            node(card,'b',row.subject)
            action('Снова предлагать',async()=>{await save([{...row,deleted:true}]);finish('again')},'',card)
            continue
          }
          const ep=tab==='episodes'
          const card=button(box,'',()=>ep?episodeView(row):personView(row),'sm-card sm-card-open')
          const meta=ep?'№'+episodeNo(row)+' · Фактов '+facts.filter(f=>f.batch===row.id).length:
            row.aliases?.join(', ')||'Персонаж'
          node(card,'small',[statusOf(row),meta].filter(Boolean).join(' · '))
          node(card,'b',ep?row.title||'Сводка':row.subject)
          node(card,'span',row.text,'sm-clip')
        }
        if(found.length>view.limit)button(box,'Показать ещё',()=>{view.limit+=40;render()})
      }
      render()
      if(undoCount)button(body,'Отменить очистку',()=>confirmReset(true))
      if(tab==='people')button(footer,'+ Персонаж',()=>editProfile({...fact(),kind:'person',aliases:[]},true),'sm-left')
      else button(footer,'+ Факт',()=>edit(fact(),true),'sm-left')
      button(footer,'Диагностика',diagnostics,'sm-link')
      button(footer,'Сводка',()=>finish('digest'),'sm-primary')
      // The first draw runs before showModal(), when the scroll range is still zero.
      queueMicrotask(()=>{if(search.isConnected)body.scrollTop=view.y})
      body.onscroll=()=>{view.y=body.scrollTop}
    }
    const selected=state.episodes.find(ep=>ep.id===episodeId)
    if(selected)episodeView(selected)
    else draw()
  })
}
