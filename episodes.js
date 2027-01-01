export const titlePrompt='Дай эпизоду короткое конкретное название на русском, например «Встреча на катке». Без номера главы, кавычек, секретов и спойлеров.'
export function titleOf(value){
  if(typeof value!=='string') return ''
  return value.trim().split(/\s+/u).slice(0,10).join(' ').slice(0,160).trim()
}

// Only currently rendered, hidden messages belong to a fold. A pin stays visible
// and does not create a second heading for the same episode.
export function episodeMap(state,lines){
  const map=new Map()
  for(const ep of state.episodes){
    for(const id of ep.sources){
      const line=lines[state.pos.get(id)]
      if(line) map.set(line.no,ep)
    }
  }
  return map
}
export function archiveGroups(map,items){
  const groups=new Map()
  for(const item of items){
    const ep=map.get(item.no)
    if(!ep) continue
    if(!groups.has(ep.id)) groups.set(ep.id,{ep,items:[]})
    groups.get(ep.id).items.push(item)
  }
  return [...groups.values()]
}
export function sourceIds(input,lines){
  if(!input.trim()) return []
  const byNo=new Map(lines.map(l=>[l.no,l.id])),ids=new Set()
  for(const part of input.split(/[,;]+/)){
    const match=/^\s*№?\s*(\d+)(?:\s*[-–—]\s*№?\s*(\d+))?\s*$/.exec(part)
    if(!match) throw Error('Укажите номера через запятую, например 15, 18, 23–25.')
    const a=Number(match[1]),b=Number(match[2]??match[1])
    if(!Number.isSafeInteger(b)||a>b||b-a>=500) throw Error('Проверьте диапазон сообщений.')
    for(let n=a;n<=b;n++){
      if(!byNo.has(n)) throw Error('Сообщение №'+n+' недоступно в этом диапазоне.')
      ids.add(byNo.get(n))
    }
    if(ids.size>500) throw Error('Выберите до 500 сообщений.')
  }
  return lines.filter(l=>ids.has(l.id)).map(l=>l.id)
}
export function combineSources(rows,lines){
  const ids=new Set(rows.flatMap(r=>r.sources))
  return lines.filter(l=>ids.has(l.id)).map(l=>l.id)
}
