import {stamp} from './memory.js'

// Only the profile id is saved. ST resolves credentials at request time.
export function profiles(ctx){
  try{
    const service=ctx.ConnectionManagerRequestService
    if(!service?.sendRequest) return []
    return service.getSupportedProfiles().filter(p=>p?.id&&p.name)
  }catch{return []}
}
function currentModel(ctx){
  const c=ctx.chatCompletionSettings
  const source=ctx.customProviders?.active?.()||c?.chat_completion_source
  return ctx.mainApi==='openai'?[source,c?.chat_completion_source==='custom'?c.custom_model:ctx.getChatCompletionModel?.()].filter(Boolean).join(' · ')||'Chat Completion':ctx.mainApi||'Текущее подключение'
}
export function analyzer(ctx,cfg,id){
  const selected=cfg.connections?.[id]?.profile
  if(!selected){
    const label=currentModel(ctx)
    return {label,key:stamp([label,ctx.extensionSettings.connectionManager?.selectedProfile])}
  }
  const p=profiles(ctx).find(p=>p.id===selected)
  if(!p) throw Error('Профиль для сводок недоступен. Выберите другой в настройках StoryMemory.')
  const model=p.custom_connection?.model||p['custom-connection']?.model||p.model
  return {id:selected,label:[p.name,p.api,model].filter(Boolean).join(' · '),key:stamp(p)}
}
export async function analyze(ctx,cfg,id,approved,request){
  const target=analyzer(ctx,cfg,id)
  if(target.key!==approved.key||target.id!==approved.id) throw Error('Подключение изменилось. Подтвердите новый запрос.')
  if(!target.id) return ctx.generateRaw({...request,trimNames:false,responseLength:2200})
  const messages=[{role:'system',content:request.systemPrompt},{role:'user',content:request.prompt}]
  const result=await ctx.ConnectionManagerRequestService.sendRequest(target.id,messages,2200,
    {extractData:true,stream:false,includePreset:true,includeInstruct:true})
  const text=typeof result==='string'?result:result?.content
  if(!text?.trim()) throw Error('Выбранный профиль не вернул текст.')
  return text
}
