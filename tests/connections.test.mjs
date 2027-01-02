import test from 'node:test'
import assert from 'node:assert/strict'
import {analyze,analyzer,profiles} from '../connections.js'
import {provider,permitted,queryVectors} from '../vectors.js'
import {stamp} from '../memory.js'
import {directory} from '../people.js'

const request={prompt:'sample',systemPrompt:'instructions'}
function example(){
  const profile={id:'p',name:'Summary',api:'openai',model:'test'}
  const sent=[],chat=[]
  const ctx={
    extensionSettings:{vectors:{source:'ollama',use_alt_endpoint:true,alt_endpoint_url:'http://localhost:11434',ollama_model:'local',score_threshold:.35}},
    mainApi:'openai',chatCompletionSettings:{chat_completion_source:'custom',custom_model:'chat'},
    generateRaw:async args=>{chat.push(args);return 'chat'},
    ConnectionManagerRequestService:{
      getSupportedProfiles:()=>[profile],
      sendRequest:async(...args)=>{sent.push(args);return {content:'summary'}}
    }
  }
  const cfg={vectors:true,connections:{a:{profile:'p'}},consents:{}}
  return {ctx,cfg,profile,sent,chat}
}

test('existing chats keep generateRaw and inherited vector consent',async()=>{
  const {ctx,cfg,sent,chat}=example()
  const main=analyzer(ctx,cfg,'b')
  assert.match(main.label,/chat/)
  assert.equal(await analyze(ctx,cfg,'b',main,request),'chat')
  assert.deepEqual(chat,[{...request,trimNames:false,responseLength:2200}])
  assert.equal(sent.length,0)
  const p=provider(ctx)
  cfg.consents.b=stamp([p.key,'b'])
  cfg.connections.b={embedding:{mode:'inherit'}}
  assert.deepEqual(provider(ctx,cfg,'b'),p)
  assert.equal(p.threshold,.35)
  assert.ok(permitted(p,cfg,'b'))
  assert.ok(!permitted(p,cfg,'a'))
})

test('a saved profile is used for one request without changing the chat provider',async()=>{
  const {ctx,cfg,sent,chat}=example()
  const before=structuredClone(ctx.extensionSettings)
  const target=analyzer(ctx,cfg,'a')
  assert.match(target.label,/Summary.*test/)
  assert.equal(await analyze(ctx,cfg,'a',target,request),'summary')
  assert.equal(sent.length,1)
  const [id,messages,limit,options]=sent[0]
  assert.equal(id,'p')
  assert.deepEqual(messages,[{role:'system',content:request.systemPrompt},{role:'user',content:request.prompt}])
  assert.equal(limit,2200)
  assert.equal(options.stream,false)
  assert.deepEqual(ctx.extensionSettings,before)
  assert.equal(chat.length,0)
})

test('missing, edited or failed profiles never silently fall back to the chat',async()=>{
  const {ctx,cfg,profile,sent,chat}=example()
  const target=analyzer(ctx,cfg,'a')
  profile.model='different'
  await assert.rejects(analyze(ctx,cfg,'a',target,request),/изменилось/)
  assert.equal(sent.length,0)
  ctx.ConnectionManagerRequestService.sendRequest=async()=>({})
  await assert.rejects(analyze(ctx,cfg,'a',analyzer(ctx,cfg,'a'),request),/не вернул/)
  delete ctx.ConnectionManagerRequestService
  assert.deepEqual(profiles(ctx),[])
  await assert.rejects(analyze(ctx,cfg,'a',target,request),/недоступен/)
  assert.equal(chat.length,0)
})

test('Ollama address and model bind consent, threshold changes do not; other chats are untouched',()=>{
  const {ctx,cfg}=example()
  const inherited=provider(ctx)
  const own=cfg.connections.a.embedding={mode:'ollama',url:'http://localhost:11434/',model:'another',threshold:.45}
  const p=provider(ctx,cfg,'a')
  assert.deepEqual(p.body,{source:'ollama',apiUrl:'http://localhost:11434',model:'another',keep:false})
  cfg.consents.a=stamp([p.key,'a'])
  own.threshold=.6
  assert.ok(permitted(provider(ctx,cfg,'a'),cfg,'a'))
  own.url='http://localhost:2222'
  assert.ok(!permitted(provider(ctx,cfg,'a'),cfg,'a'))
  own.url='http://localhost:11434/'
  own.model='other'
  assert.ok(!permitted(provider(ctx,cfg,'a'),cfg,'a'))
  assert.deepEqual(provider(ctx,cfg,'b'),inherited)
  assert.deepEqual(provider(ctx),inherited)
})

test('invalid overrides do not select a different source or include credentials',()=>{
  const {ctx,cfg}=example()
  for(const url of ['file:///tmp/test','http://name:pass@localhost','https://example.test/?x=1','']){
    cfg.connections.a.embedding={mode:'ollama',model:'a',url,threshold:.5}
    assert.equal(provider(ctx,cfg,'a').available,false)
  }
  for(const api of ['transformers','ollama','unknown']){
    cfg.connections.a.embedding={mode:'api',api,model:'a',threshold:.5}
    assert.equal(provider(ctx,cfg,'a').available,false)
  }
})

test('API and built-in overrides use ST transport, ask for consent and never pass a key',async()=>{
  const {ctx,cfg}=example()
  for(const source of ['transformers','openai','openrouter']){
    const local=source==='transformers'
    cfg.connections.a.embedding={mode:local?'local':'api',api:source,model:'test',threshold:.5}
    const p=provider(ctx,cfg,'a')
    assert.deepEqual(p.body,local?{source}:{source,model:'test'})
    assert.ok(!permitted(p,cfg,'a'))
    const res=await queryVectors(ctx,'a',cfg,[{text:'sample'}],'sample')
    assert.match(res.notes[0],/разрешить/)
    cfg.consents.a=stamp([p.key,'a'])
    assert.ok(permitted(p,cfg,'a'))
  }
})

test('a witness is linked without becoming the subject of the fact',()=>{
  const person=(id,subject,aliases=[])=>({id,subject,aliases,type:'fact',kind:'person'})
  const dir=directory([person('1','Мария',['Маша']),person('2','Игорь')])
  const row={text:'Маша работает в музее',known:[{name:'Игорь',personId:'2'}],people:['1','2']}
  assert.deepEqual(dir.about(row),['1'])
  assert.deepEqual(dir.links(row),['1','2'])
})
