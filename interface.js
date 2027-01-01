import {sourceIds,titleOf} from './episodes.js'
import {kinds,modes,ops,defaults,instruction,fact,accepted,stamp,rangeFor,rebind} from './memory.js'
import {isPerson,normalPerson,names,key,combine,linkFact} from './people.js'
import {actions as auditActions,protectedRow} from './audit.js'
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
  const group=node(label,'span','','sm-slider')
  const slider=node(group,'input'),number=node(group,'input')
  slider.type='range'
  number.type='number'
  for(const el of [number,slider]){
    el.min=min;el.max=max;el.step=step;el.value=c[key]
    el.setAttribute('aria-label',title)
  }
  function apply(value){
    const fixed=Math.min(max,Math.max(min,Math.round(Number(value)||0)))
    number.value=slider.value=c[key]=fixed
  }
  slider.oninput=()=>apply(slider.value)
  number.onchange=()=>apply(number.value)
  const reset=button(group,'↺',e=>{e.preventDefault();apply(defaults[key])},'sm-reset')
  reset.title='По умолчанию'
  reset.setAttribute('aria-label','Сбросить «'+title+'»')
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
    const close=button(head,'×',()=>finish(null),'sm-x')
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
      button(footer,'Отмена',()=>finish(null))
      action('Сохранить',fn,'sm-primary')
    }
    try {
      draw({body,footer,error,action,actions,finish,dialog:d})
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
export function quickMenu(){
  return popup('StoryMemory',({body,finish})=>{
    body.classList.add('sm-menu')
    for(const [key,label] of [['again','Память чата'],['profiles','Персонажи'],['digest','Создать сводку'],['audit','Обновить факты'],['settings','Настройки']])
      button(body,label,()=>finish(key))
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
  const c={...config,consents:{...config.consents},sharedChats:{...config.sharedChats}}, p=provider(ctx)
  const initial=JSON.stringify(c)
  return popup('Сюжетная память',({body,footer,actions,finish})=>{
    const draw=()=>{
      body.replaceChildren()
      if(id){
        const tabs=node(body,'div','','sm-tabs')
        const go=tab=>{if(JSON.stringify(c)===initial||confirm('Выйти без сохранения настроек?')) finish(tab)}
        button(tabs,'Записи',()=>go('again'))
        button(tabs,'Персонажи',()=>go('profiles'))
        button(tabs,'Настройки',()=>{},'sm-primary')
      }
      const mode=node(body,'label','Режим создания сводок')
      choose(mode,{manual:'Вручную',auto:'Автоматически'},c.mode,value=>{c.mode=value;draw()})
      if(c.mode==='auto'){
        quantity(body,'Сообщений между сводками',c,'interval',2,200)
        node(body,'small','Через 12 секунд бездействия предложит обработать новые сообщения. Отправка требует подтверждения.')
      }else node(body,'small','Введите в чате /'+command+' 1-20 для указанного диапазона или /'+command+' для сообщений после последней сводки.')
      quantity(body,'Не скрывать последних сообщений',c,'keep',0,200)
      node(body,'small','Старые обработанные сообщения свернутся в архив. Закрепления и новая переписка останутся на экране. Чтобы вернуть реплики в чат, отключите подключение воспоминаний к ответам.')
      quantity(body,'Максимум фактов за сводку',c,'maxFacts',1,8)
      quantity(body,'Бюджет памяти в токенах',c,'budget',50,8000,50)
      for(const [key,title] of [['preview','Проверять сводку перед сохранением'],['preselect','Заранее отмечать замены фактов в сводке'],['detect','Выявлять новых персонажей при создании сводки'],['checkBooks','Учитывать карточку, персону и лорбуки'],['recall','Подключать воспоминания к ответам'],['last','Всегда включать последнюю сводку'],['notify','Показывать уведомления в чате'],['vectors','Использовать векторный поиск Таверны']])
        check(body,title,c[key],value=>{c[key]=value})
      if(id){
        check(body,'Искать по сводкам независимо от знаний',c.sharedChats[id]===true,v=>{
          if(v)c.sharedChats[id]=true
          else delete c.sharedChats[id]
        })
        node(body,'small','Только для этого чата. Текст старых и новых сводок станет доступен персонажу и включённому векторному поиску, даже если факт закрыт или устарел. Уберите секреты из самих сводок. Ограничения фактов и реплик сохранятся.')
      }
      node(body,'small','Отправка переписки анализатору требует подтверждения и может быть платной. Замены старых фактов всегда требуют проверки.')
      const prompt=details(body,'Промт создания сводки')
      field(prompt,c.prompt,v=>{c.prompt=v},'Инструкция для анализатора',6)
      node(prompt,'small','Схема ответа и правила ссылок на реплики добавляются автоматически.')
      button(prompt,'Восстановить промт',()=>{c.prompt=instruction;prompt.querySelector('textarea').value=instruction})
      const titles=details(body,'Промт названия эпизода')
      const title=field(titles,c.titlePrompt,v=>{c.titlePrompt=v},'Как называть эпизоды',3)
      node(titles,'small','До 10 слов. Название создаётся вместе со сводкой. Его можно изменить вручную.')
      button(titles,'Восстановить промт',()=>{title.value=c.titlePrompt=defaults.titlePrompt})
      const audit=details(body,'Промт обновления фактов')
      const custom=field(audit,c.auditPrompt,v=>{c.auditPrompt=v},'Инструкция для ревизии',6)
      button(audit,'Восстановить промт',()=>{custom.value=c.auditPrompt=defaults.auditPrompt})
      const vectors=details(body,'Векторный поиск · '+p.label)
      node(vectors,'small',p.available?'Модель выбирается в Vector Storage. StoryMemory хранит свой индекс этого чата.':'Источник недоступен. Работает поиск по тексту и свойствам.')
      check(vectors,'Искать в оригинальных репликах архива',c.archive,v=>{c.archive=v})
      quantity(vectors,'Предыдущих сообщений для поиска',c,'depth',1,12)
      if(p.external&&id){
        const key=stamp([p.key,id])
        check(vectors,'Разрешаю отправлять факты, персонажей, сводки, выбранный архив и поисковые фразы этого чата источнику '+p.label+'. Возможна оплата.',c.consents[id]===key,v=>{if(v)c.consents[id]=key;else delete c.consents[id]})
      }
      node(vectors,'small','Бюджет относится к вставке StoryMemory. Собственное добавление сообщений из Vector Storage и других расширений настраивается отдельно.')
      button(body,'По умолчанию',()=>{Object.assign(c,defaults,{consents:{},sharedChats:{}});draw()})
    }
    draw()
    actions(async()=>{
      if(!c.prompt.trim()||!c.auditPrompt.trim()||!c.titlePrompt.trim()) throw Error('Заполните промт или восстановите стандартный.')
      await save(c)
      finish(true)
    })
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
    node(note,'b',ops[p.op]+' · прежняя запись')
    node(note,'p',p.old)
    node(note,'small','Основание — «'+p.quote+'»')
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
function proposedPeople(body,draft){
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
    draft.people.push(item);attach(item)
    cards.lastElementChild.querySelector('input').focus()
  })
}
export function review(draft,range,people,save){
  return popup('Проверка сводки',({body,footer,action,actions,finish})=>{
    node(body,'small',range)
    titleField(body,draft.episode)
    const label=node(body,'label','Сводка')
    field(label,draft.episode.text,v=>{draft.episode.text=v},'Сводка',5)
    const heading=node(body,'b')
    const count=()=>{heading.textContent='Факты · '+draft.facts.length}
    const cards=node(body,'div','','sm-grid')
    const updateSources=new Map()
    const attach=f=>updateSources.set(f,factEditor(cards,f,people,draft.lines,()=>{
      draft.facts.splice(draft.facts.indexOf(f),1)
      count()
    }))
    draft.facts.forEach(attach)
    count()
    button(body,'+ Добавить факт',()=>{
      const f={...fact(),batch:draft.episode.id}
      draft.facts.push(f)
      attach(f);count()
      cards.lastElementChild.querySelector('textarea').focus()
    })
    proposedPeople(body,draft)
    button(footer,'Перегенерировать',()=>finish('retry'),'sm-left')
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
export function library({state,episodeId,undoRevision,showPeople=false,lines,people,save,jump,range,trace,status,reindex,probe,resetMemory,undoCount}){
  return popup('Память чата',({body,footer,action,finish,error,dialog})=>{
    const dir=state.dir
    const counts=new Map()
    for(const r of state.records) if(r.type==='fact'&&!isPerson(r)){
      for(const id of dir.links(r)) counts.set(id,(counts.get(id)||0)+1)
    }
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
    const tabs=(selected)=>{
      const bar=node(body,'div','','sm-tabs')
      button(bar,'Записи',draw,selected?'':'sm-primary')
      button(bar,'Персонажи · '+dir.visible.length,profiles,selected?'sm-primary':'')
      button(bar,'Настройки',()=>finish('settings'))
    }
    for(const r of records) for(const k of r.known||[]) peopleSet.add(k.name)
    const nameList=[...peopleSet]
    let query='',filter='all',person='',linked=null,limit=40
    const reset=()=>{
      error.textContent=''
      body.replaceChildren()
      footer.replaceChildren()
      body.scrollTop=0
    }
    function editProfile(original,fresh=false){
      reset()
      dialog.querySelector('h2').textContent=fresh?'Добавить персонажа':'Изменить персонажа'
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
      button(footer,'Назад',profiles)
      action('Сохранить',async()=>{
        const other=others.find(p=>p.id===merge)
        if(other&&!confirm('Объединить с «'+other.subject+'»?')) return
        if(!fresh&&key(row.subject)!==key(original.subject)) row.aliases.push(original.subject)
        const next=normalPerson(other?combine(row,other):row,dir.people.filter(p=>p!==other))
        await save(other?[next,{...other,deleted:true}]:[next])
        finish('profiles')
      },'sm-primary')
    }
    function profiles(){
      reset()
      dialog.querySelector('h2').textContent='Память чата'
      tabs(true)
      const input=field(body,'',()=>renderPeople(),'Поиск по имени или описанию')
      const list=node(body,'div','','sm-grid')
      function renderPeople(){
        list.replaceChildren()
        for(const p of state.records.filter(isPerson)){
          if(!key([...names(p),p.text].join(' ')).includes(key(input.value))) continue
          const card=node(list,'section')
          node(card,'b',p.subject)
          if(p.ignored){
            node(card,'small','Не предлагать')
            action('Снова предлагать',async()=>{await save([{...p,deleted:true}]);finish('profiles')},'',card)
            continue
          }
          if(p.aliases.length) node(card,'small',p.aliases.join(', '))
          if(p.text!==p.subject) node(card,'p',p.text)
          const no=lines[state.pos.get(p.firstId)]?.no
          if(no!=null) node(card,'small','Первое появление · №'+no)
          if(state.stale.has(p.id)) node(card,'small','Исходная реплика изменилась. Карточка временно не участвует в ответах.')
          const count=counts.get(p.id)||0
          const controls=node(card,'div','','sm-row')
          button(controls,'Изменить',()=>editProfile(p))
          button(controls,'Факты · '+count,()=>{linked=p;filter='fact';person=query='';draw()})
        }
        if(!list.children.length) node(list,'p','Персонажей пока нет. Добавьте вручную или при проверке сводки.','sm-empty')
      }
      renderPeople()
      button(footer,'+ Персонаж',()=>editProfile({...fact(),kind:'person',aliases:[]},true),'sm-primary')
    }
    const edit=(original,fresh=false)=>{
      reset()
      dialog.querySelector('h2').textContent=fresh?'Добавить факт':'Изменить запись'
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
      button(footer,'Назад',draw)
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
      reset()
      dialog.querySelector('h2').textContent='Проверить сводку'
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
      reset()
      dialog.querySelector('h2').textContent=undo?'Вернуть память?':'Очистить память чата?'
      if(undo) node(body,'p','Будет восстановлено записей — '+undoCount+'. Обработанные сообщения снова свернутся согласно настройкам.')
      else{
        const episodes=records.filter(r=>r.type==='episode').length
        const manual=records.filter(r=>r.type==='fact'&&!r.batch&&!r.audit).length
        node(body,'b','Сводок — '+episodes+' · фактов — '+(records.length-episodes)+', из них ручных — '+manual)
        node(body,'p','Из памяти текущего чата исчезнут все записи, включая закреплённые, отключённые и требующие проверки. Реплики из архива вернутся в переписку.')
        node(body,'small','Другие чаты и ветки сохранятся. Вы сможете отменить очистку до следующего изменения памяти. История версий останется в локальной базе.')
      }
      button(footer,'Отмена',draw)
      action(undo?'Восстановить':'Да, очистить всё',async()=>{
        await resetMemory(undo)
        finish('again')
      },undo?'sm-primary':'sm-danger')
    }
    function draw(){
      reset()
      dialog.querySelector('h2').textContent='Память чата'
      node(body,'small','Обработано '+state.covered.size+' из '+lines.length+' · сводок '+records.filter(r=>r.type==='episode').length+' · '+status())
      tabs(false)
      const tools=node(body,'div','','sm-tools')
      button(tools,'Обновить факты',()=>finish('audit'))
      if(undoRevision) action('Отменить ревизию',async()=>{
        if(!confirm('Вернуть память к состоянию перед последней ревизией?')) return
        await undoRevision();finish('again')
      },'sm-link',tools)
      if(linked) button(body,'Факты · '+linked.subject+'   ×',()=>{linked=null;draw()},'sm-link')
      if(undoCount) button(body,'Отменить очистку · '+undoCount,()=>confirmReset(true))
      if(state.stale.size){
        const warning=node(body,'div','','sm-change')
        node(warning,'b','На проверке · '+state.stale.size)
        node(warning,'small','Изменились исходные сообщения. Эти записи сохранены и пока не участвуют в ответах.')
        button(warning,'Показать записи',()=>{filter='stale';person=query='';draw()})
      }
      const search=node(body,'div','','sm-tools')
      field(search,query,v=>{query=v;limit=40;render()},'Поиск по памяти')
      choose(search,{all:'Все записи',fact:'Факты',episode:'Сводки',stale:'На проверке',pin:'Закреплённые',past:'В прошлом',wrong:'Ошибочные',off:'Отключённые'},filter,v=>{filter=v;limit=40;render()},'Фильтр записей')
      const who=node(body,'label','Чьи знания показать')
      choose(who,Object.fromEntries([['','Все персонажи'],...nameList.map(n=>[n,n])]),person,v=>{person=v;render()})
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
      action('Перестроить индекс',async()=>{
        await reindex((n,total)=>result.textContent='Обработано '+n+' из '+total)
        result.textContent='Индекс готов'
      },'',actions)
      node(searchTest,'small','Без генерации ответа. Если вы разрешили внешний поиск, текст отправится выбранному сервису.')
      const box=node(body,'div','','sm-grid')
      if(state.records.length) button(body,'Очистить всю память чата',()=>confirmReset(false),'sm-danger')
      function render(){
        box.replaceChildren()
        const filtered=records.filter(r=>{
          if(linked&&(r.type!=='fact'||!dir.links(r).includes(linked.id))) return
          if(person&&r.known&&!r.known.some(k=>(k.name===person||(dir.resolve(person)&&dir.resolve(person)===dir.resolve(k.name,k.personId)))&&!['unknown','not_known'].includes(k.mode))) return false
          if(query&&![r.title,r.text,r.property,r.subject,kinds[r.kind],...dir.links(r).flatMap(id=>names(dir.byId.get(id)))].join(' ').toLowerCase().includes(query.toLowerCase())) return false
          if(filter==='wrong') return r.wrong
          const past=r.past||state.ended.has(r.id)
          if(filter==='stale') return state.stale.has(r.id)
          return filter==='past'?past:filter==='off'?r.off:filter==='pin'?r.pin:filter==='all'||r.type===filter
        }).sort((a,b)=>Number(!!b.pin)-Number(!!a.pin)||b.time-a.time)
        if(!filtered.length) node(box,'p',records.length?'Нет совпадений.':'Здесь появятся сводки и факты. Начните с /memory или добавьте факт вручную.','sm-empty')
        for(const row of filtered.slice(0,limit)){
          const card=node(box,'section','','sm-fact')
          const oldVersion=['reveal','refine','merge'].includes(state.successor.get(row.id)?.op)
          const past=row.past||state.ended.has(row.id)
          const markers=[row.pin?'Закреплено':'',row.wrong?'Ошибочный':'',row.off?'Отключено':'',oldVersion?'Прежняя версия':past?'В прошлом':'',row.type==='episode'?(row.title||'Сводка'):kinds[row.kind],row.subject,row.property].filter(Boolean)
          if(state.stale.has(row.id)) markers.unshift('На проверке')
          node(card,'b',markers.join(' · '))
          node(card,'p',row.text)
          const since=lines[state.pos.get(row.since)]?.no
          const successor=state.successor.get(row.id)
          const until=lines[state.pos.get(row.until||(['reveal','refine','merge'].includes(successor?.op)?null:successor?.since))]?.no
          if(row.type==='fact'&&(since!=null||until!=null)) node(card,'small',[since!=null?'С №'+since:'',until!=null?'до №'+until:''].filter(Boolean).join(' '))
          if(row.known) node(card,'small',row.known.map(k=>(dir.resolve(k.name,k.personId)?.subject||k.name)+' — '+modes[k.mode].toLowerCase()+(state.pos.has(k.since)?' с №'+lines[state.pos.get(k.since)].no:'')).join(', ')||'Никто не знает')
          const controls=node(card,'div','','sm-row')
          button(controls,'Изменить',()=>edit(row))
          showHistory(card,row)
          if(state.stale.has(row.id)){
            if(row.type==='episode') button(controls,'Проверить',()=>checkSources(row),'sm-link')
          }else if(row.type==='episode'){
            button(controls,'№'+range(row.sources),()=>{finish(null);void jump(row.sources[0])},'sm-link')
          }
          if(row.type==='fact') sourceLinks(card,row)
        }
        if(filtered.length>limit) button(box,'Показать ещё',()=>{limit+=40;render()})
      }
      render()
      button(footer,'+ Факт',()=>edit(fact(),true),'sm-left')

      button(footer,'Сводка',()=>finish('digest'),'sm-primary')
    }
    function sourceLinks(card,row){
      const host=node(card,'div','','sm-source-list')
      node(host,'small',row.sources.length?'Источники':'Источник не указан')
      const link=(key,label='')=>{
        const no=lines[state.pos.get(key)]?.no
        if(no==null) node(host,'small','Реплика изменилась')
        else button(host,label+'№'+no,()=>{finish(null);void jump(key)},'sm-link')
      }
      for(const id of row.sources) link(id)
      if(row.evidence&&!row.sources.includes(row.evidence)) link(row.evidence,'Изменение · ')
      if(row.until) link(row.until,'Основание · ')
    }
    function episodeView(ep){
      reset()
      dialog.querySelector('h2').textContent=ep.title||'Архив'
      node(body,'small','Сводка · №'+range(ep.sources))
      node(body,'p',ep.text)
      button(body,'Изменить сводку',()=>edit(ep),'sm-link')
      const facts=records.filter(r=>r.batch===ep.id)
      node(body,'b','Факты эпизода · '+facts.length)
      for(const row of facts){
        const card=node(body,'section')
        const status=state.stale.has(row.id)?'На проверке':row.wrong?'Ошибка':row.off?'Отключено':row.past||state.ended.has(row.id)?'В прошлом':''
        node(card,'b',[kinds[row.kind],status].filter(Boolean).join(' · '))
        node(card,'p',row.text)
        sourceLinks(card,row)
        button(card,'Изменить',()=>edit(row),'sm-link')
      }
      button(footer,'Память чата',draw,'sm-left')
      button(footer,'Закрыть',()=>finish(null),'sm-primary')
    }
    const selected=state.episodes.find(ep=>ep.id===episodeId)
    if(selected) episodeView(selected)
    else if(showPeople) profiles()
    else draw()
  })
}
