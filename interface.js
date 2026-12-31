import {kinds,modes,ops,defaults,instruction,fact,accepted,stamp,rangeFor,rebind} from './memory.js'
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
    node(body,'small','Для установки по ссылке в основной профиль остановите Таверну в Termux через Ctrl+C и выполните команду ниже. При установке из ZIP следуйте инструкции в архиве.')
    const cmd=field(body,'cd ~/SillyTavern && bash data/default-user/extensions/StoryMemory/install.sh && bash start.sh',()=>{},'Команда для Termux',3)
    cmd.readOnly=true
    button(body,'Скопировать команду',async e=>{
      try{await navigator.clipboard.writeText(cmd.value);e.target.textContent='Скопировано'}
      catch{cmd.focus();cmd.select()}
    })
    node(body,'small','После перезапуска обновите страницу. Используйте только доверенные серверные плагины.')
    button(footer,'Закрыть',()=>finish(null))
  })
}
export function settings(config,ctx,id,save,command='memory'){
  const c={...config,consents:{...config.consents}}, p=provider(ctx)
  return popup('Сюжетная память',({body,footer,actions,finish})=>{
    const draw=()=>{
      body.replaceChildren()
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
      for(const [key,title] of [['preview','Проверять сводку перед сохранением'],['recall','Подключать воспоминания к ответам'],['last','Всегда включать последнюю сводку'],['notify','Показывать уведомления в чате'],['vectors','Использовать векторный поиск Таверны']])
        check(body,title,c[key],value=>{c[key]=value})
      node(body,'small','Отправка переписки анализатору требует подтверждения и может быть платной. Замены старых фактов всегда требуют проверки.')
      const prompt=details(body,'Промт создания сводки')
      field(prompt,c.prompt,v=>{c.prompt=v},'Инструкция для анализатора',6)
      node(prompt,'small','Схема ответа и правила ссылок на реплики добавляются автоматически.')
      button(prompt,'Восстановить промт',()=>{c.prompt=instruction;prompt.querySelector('textarea').value=instruction})
      const vectors=details(body,'Векторный поиск · '+p.label)
      node(vectors,'small',p.available?'Модель выбирается в Vector Storage. StoryMemory хранит свой индекс этого чата.':'Источник недоступен. Работает поиск по тексту и свойствам.')
      check(vectors,'Искать в оригинальных репликах архива',c.archive,v=>{c.archive=v})
      quantity(vectors,'Предыдущих сообщений для поиска',c,'depth',1,12)
      if(p.external&&id){
        const key=stamp([p.key,id])
        check(vectors,'Разрешаю отправлять факты, сводки, выбранный архив и поисковые фразы этого чата источнику '+p.label+'. Возможна оплата.',c.consents[id]===key,v=>{if(v)c.consents[id]=key;else delete c.consents[id]})
      }
      node(vectors,'small','Бюджет относится к вставке StoryMemory. Собственное добавление сообщений из Vector Storage и других расширений настраивается отдельно.')
      button(body,'По умолчанию',()=>{Object.assign(c,defaults,{consents:{}});draw()})
    }
    draw()
    actions(async()=>{
      if(!c.prompt.trim()) throw Error('Заполните промт или восстановите стандартный.')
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
function factEditor(host,r,people,remove) {
  const card=node(host,'section','','sm-fact')
  const top=node(card,'div','','sm-row')
  const reset=()=>{if(r.proposal){r.proposal.accept=false;card.querySelector('.sm-change input').checked=false}}
  field(top,r.text,v=>{r.text=v;reset()},'Текст факта',3)
  if(remove) button(top,'×',()=>{remove();card.remove()},'sm-x').setAttribute('aria-label','Удалить факт')
  const meta=node(card,'div','','sm-meta')
  const knows=details(meta,'')
  const list=node(knows,'div','','sm-grid')
  const nameSet=new Set([...people,...(r.known||[]).map(k=>k.name)].filter(Boolean))
  const render=()=>{
    list.replaceChildren()
    const visible=r.known?.filter(k=>!['not_known','unknown'].includes(k.mode)).map(k=>k.name)
    knows.querySelector('summary').textContent=r.known?'Знают · '+(visible.join(', ')||'никто'):'Без ограничения знаний'
    check(list,'Без ограничения знаний',!r.known,v=>{r.known=v?null:[];reset();render()})
    if(!r.known) return
    for(const name of nameSet) {
      const row=node(list,'label',name)
      const person=r.known.find(k=>k.name===name)
      choose(row,modes,person?.mode||'unknown',mode=>{
        r.known=r.known.filter(k=>k.name!==name)
        r.known.push({name,mode})
        reset();render()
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
    reset()
  },'Тип факта')
  meta.prepend(type)
  render()
  const props=details(card,'О ком и какое свойство')
  field(props,r.subject,v=>{r.subject=v;reset()},'О ком или о чём')
  field(props,r.property,v=>{r.property=v;reset()},'Например, рост или место работы')
  if(r.proposal){
    const p=r.proposal, note=node(card,'div','','sm-change')
    node(note,'b',ops[p.op]+' · прежняя запись')
    node(note,'p',p.old)
    node(note,'small','Основание — «'+p.quote+'»')
    check(note,'Применить изменение прежней записи',p.accept,v=>{p.accept=v})
    node(note,'small','Без отметки сохранится только новый факт.')
  }
  if(r.op) node(card,'small','Связь с прежней записью · '+ops[r.op])
}
export function review(draft,range,people,save){
  return popup('Проверка сводки',({body,footer,action,actions,finish})=>{
    node(body,'small',range)
    const label=node(body,'label','Сводка')
    field(label,draft.episode.text,v=>{draft.episode.text=v},'Сводка',5)
    const heading=node(body,'b')
    const count=()=>{heading.textContent='Факты · '+draft.facts.length}
    const cards=node(body,'div','','sm-grid')
    const attach=f=>factEditor(cards,f,people,()=>{
      draft.facts.splice(draft.facts.indexOf(f),1)
      count()
    })
    draft.facts.forEach(attach)
    count()
    button(body,'+ Добавить факт',()=>{
      const f={...fact(),batch:draft.episode.id}
      draft.facts.push(f)
      attach(f);count()
      cards.lastElementChild.querySelector('textarea').focus()
    })
    button(footer,'Перегенерировать',()=>finish('retry'),'sm-left')
    actions(async()=>{await save(accepted(draft));finish('saved')})
  })
}

export function library({state,lines,people,save,jump,range,trace,status,reindex,probe,resetMemory,undoCount}){
  return popup('Память чата',({body,footer,action,finish,error,dialog})=>{
    const peopleSet=new Set(people)
    const records=state.records
    for(const r of records) for(const k of r.known||[]) peopleSet.add(k.name)
    const nameList=[...peopleSet]
    let query='',filter='all',person='',limit=40
    const reset=()=>{
      error.textContent=''
      body.replaceChildren()
      footer.replaceChildren()
      body.scrollTop=0
    }
    const edit=(original,fresh=false)=>{
      reset()
      dialog.querySelector('h2').textContent=fresh?'Добавить факт':'Изменить запись'
      const row=structuredClone(original)
      if(row.type==='episode') field(body,row.text,v=>row.text=v,'Сводка',8)
      else factEditor(body,row,nameList)
      if(row.quote) node(body,'small','Основание — «'+row.quote+'»')
      check(body,'Закрепить',row.pin,v=>row.pin=v)
      check(body,'Отключить',row.off,v=>row.off=v)
      if(row.type==='fact') check(body,'В прошлом',row.past,v=>row.past=v)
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
        await save([row])
        finish('again')
      },'sm-primary')
    }
    function report(container,res){
      container.classList.add('sm-report')
      container.replaceChildren()
      if(!res){node(container,'small','Пока нет данных о запросе в этой вкладке.');return}
      node(container,'small',res.mode+' · ≈ '+res.tokens+' токенов · скрыто из запроса '+res.removed.size)
      if(res.skipped) node(container,'small','Не поместилось в бюджет · '+res.skipped)
      for(const row of res.selected){
        node(container,'b',row.reason)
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
      node(body,'small','После подтверждения сводка и связанные факты снова смогут участвовать в ответах. Изменения старых фактов без подтверждающей цитаты будут отвязаны.')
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
        const manual=records.filter(r=>r.type==='fact'&&!r.batch).length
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
      if(undoCount) button(body,'Отменить очистку · '+undoCount,()=>confirmReset(true))
      if(state.stale.size){
        const warning=node(body,'div','','sm-change')
        node(warning,'b','На проверке · '+state.stale.size)
        node(warning,'small','Изменились исходные сообщения. Эти записи сохранены и пока не участвуют в ответах.')
        button(warning,'Показать записи',()=>{filter='stale';person=query='';draw()})
      }
      const search=node(body,'div','','sm-tools')
      field(search,query,v=>{query=v;limit=40;render()},'Поиск по памяти')
      choose(search,{all:'Все записи',fact:'Факты',episode:'Сводки',stale:'На проверке',pin:'Закреплённые',past:'В прошлом',off:'Отключённые'},filter,v=>{filter=v;limit=40;render()},'Фильтр записей')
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
        report(result,await probe(input.value))
      },'',actions)
      action('Перестроить индекс',async()=>{
        await reindex((n,total)=>result.textContent='Обработано '+n+' из '+total)
        result.textContent='Индекс готов'
      },'',actions)
      node(searchTest,'small','Без генерации ответа. Если вы разрешили внешний поиск, текст отправится выбранному сервису.')
      const box=node(body,'div','','sm-grid')
      if(records.length) button(body,'Очистить всю память чата',()=>confirmReset(false),'sm-danger')
      function render(){
        box.replaceChildren()
        const filtered=records.filter(r=>{
          if(person&&r.known&&!r.known.some(k=>k.name===person&&!['unknown','not_known'].includes(k.mode))) return false
          if(query&&![r.text,r.property,r.subject,kinds[r.kind]].join(' ').toLowerCase().includes(query.toLowerCase())) return false
          const past=r.past||state.ended.has(r.id)
          if(filter==='stale') return state.stale.has(r.id)
          return filter==='past'?past:filter==='off'?r.off:filter==='pin'?r.pin:filter==='all'||r.type===filter
        }).sort((a,b)=>Number(!!b.pin)-Number(!!a.pin)||b.time-a.time)
        if(!filtered.length) node(box,'p',records.length?'Нет совпадений.':'Здесь появятся сводки и факты. Начните с /memory или добавьте факт вручную.','sm-empty')
        for(const row of filtered.slice(0,limit)){
          const card=node(box,'section','','sm-fact')
          const past=row.past||state.ended.has(row.id)
          const markers=[row.pin?'Закреплено':'',row.off?'Отключено':'',past?'В прошлом':'',row.type==='episode'?'Сводка':kinds[row.kind],row.subject,row.property].filter(Boolean)
          if(state.stale.has(row.id)) markers.unshift('На проверке')
          node(card,'b',markers.join(' · '))
          node(card,'p',row.text)
          if(row.known) node(card,'small',row.known.map(k=>k.name+' — '+modes[k.mode].toLowerCase()).join(', ')||'Никто не знает')
          const controls=node(card,'div','','sm-row')
          button(controls,'Изменить',()=>edit(row))
          const sources=row.sources.length?row.sources:state.episodes.find(e=>e.id===row.batch)?.sources
          if(state.stale.has(row.id)){
            if(row.type==='episode') button(controls,'Проверить',()=>checkSources(row),'sm-link')
          }else if(sources?.length) button(controls,'№'+range(sources),()=>{finish(null);void jump(sources[0])},'sm-link')
        }
        if(filtered.length>limit) button(box,'Показать ещё',()=>{limit+=40;render()})
      }
      render()
      button(footer,'+ Факт',()=>edit(fact(),true),'sm-left')
      button(footer,'Настройки',()=>finish('settings'))
      button(footer,'Сводка',()=>finish('digest'),'sm-primary')
    }
    draw()
  })
}
