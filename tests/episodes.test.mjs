import test from 'node:test'
import assert from 'node:assert/strict'
import {MemoryDB} from '../server/index.mjs'
import {defaults,uid,transcript,projection,requestFor,parseDraft,accepted,archived,updateHidden,rebind,material} from '../memory.js'
import {titleOf,episodeMap,archiveGroups,sourceIds} from '../episodes.js'
import {planAudit,parseAudit,prepareAudit} from '../audit.js'

const chat=Array.from({length:12},(_,i)=>({name:'Лев',send_date:i,mes:'Фраза '+i,pinned:i===3}))
const lines=transcript(chat)
const cfg={...defaults,keep:2,titlePrompt:'Кратко опиши место действия.'}
const draft=(first,end,facts=[],prior=[],config=cfg)=>parseDraft(JSON.stringify({
  title:'На катке',episode:'Утро',facts
}),lines.slice(first,end+1),prior,config)
const initial=accepted(draft(1,5,[{text:'Живёт в Москве',lines:[2,4],known:[{name:'Лев',mode:'confirmed'}]}]))
const before=initial[1]
const change={text:'Живёт в Перми',lines:[8],quote:'Фраза 8',op:'replace',target:1}
function revise(fields,rows=initial){
  const doc={lines,config:cfg,rows,rev:1,id:uid(),state:projection(rows,lines)}
  const plan=planAudit(doc)
  const {out}=parseAudit(JSON.stringify({changes:[{why:'Прямое указание',line:8,...change,...fields}]}),plan,plan.pages[0])
  return prepareAudit(doc,out.map(c=>({...c,accept:true})))[0]
}
const edit=i=>transcript(chat.map((m,j)=>j===i?{...m,swipe_id:1}:m))

test('one title prompt, ten words, manual edits and old untitled summaries in SQLite',t=>{
  const prompt=requestFor(lines,[],cfg,'Анна')
  assert.ok(prompt.systemPrompt.includes(cfg.titlePrompt))
  assert.equal(titleOf('  а б в\nг д е ж з и к л  '),'а б в г д е ж з и к')
  assert.equal(titleOf(undefined),'')
  const d=draft(6,10)
  d.episode.title='  Вечер  у   озера  '
  const old={...initial[0]}
  delete old.title
  const rows=[old,...accepted(d)]
  const db=new MemoryDB(':memory:'),id=uid()
  t.after(()=>db.close())
  db.commit(id,0,rows)
  const map=episodeMap(projection(db.read(id).rows,lines),lines)
  assert.equal(map.get(6).title,'Вечер у озера')
  assert.equal(map.get(2).title,undefined)
  assert.notEqual(map.get(5).id,map.get(6).id)
})
test('consecutive episodes with same title keep pins and last messages visible, including partial DOM',()=>{
  const state=projection([...initial,...accepted(draft(6,10))],lines)
  const removed=archived(state,lines,cfg)
  const view=structuredClone(chat)
  updateHidden(view,lines,removed)
  const items=lines.filter(l=>view[l.no].storyMemoryHidden)
  const map=episodeMap(state,lines)
  const groups=list=>archiveGroups(map,list).map(g=>g.items.map(l=>l.no))
  assert.deepEqual(groups(items),[[1,2,4,5],[6,7,8]])
  assert.deepEqual(groups(items.slice(3)),[[5],[6,7,8]])
  assert.deepEqual(groups([]),[])
  assert.deepEqual(transcript(view),lines)
  assert.equal(episodeMap(projection(initial,edit(4)),edit(4)).size,0)
})
test('exact source numbers including zero, chronological deduplication, invalid ids and renumbering',()=>{
  const ids=sourceIds('4, №0, 1–2, 2',lines)
  assert.deepEqual(ids,[0,1,2,4].map(n=>lines[n].id))
  for(const s of ['1-20','1-3, 5x','5-3','1-9999999999']) assert.throws(()=>sourceIds(s,lines))
  const shifted=transcript(chat.slice(1)),state=projection(initial,shifted)
  assert.deepEqual(before.sources.map(s=>shifted[state.pos.get(s)].no),[1,3])
  const missing=accepted(draft(1,4,[{text:'Без источника',lines:[123]}]))[1]
  assert.deepEqual(missing.sources,[])
  assert.equal(missing.since,undefined)
  assert.equal(before.since,undefined)
})
test('unchecked proposals and invalid quotes cannot silently create duplicate facts',()=>{
  const d=draft(6,9,[change],[before])
  assert.equal(d.facts[0].proposal.accept,true)
  d.facts[0].proposal.accept=false
  assert.equal(accepted(d).length,1)
  assert.equal(accepted(draft(6,9,[change],[before],{...cfg,preselect:false})).length,1)
  assert.equal(accepted(draft(6,9,[{...change,quote:'Не было'}],[before])).length,1)
  const again=draft(6,9,[change,change],[before])
  assert.deepEqual(again.facts.map(r=>r.proposal.accept),[true,false])
  const next=accepted(again)[1]
  assert.deepEqual(next.sources,[lines[8].id])
  assert.equal(next.target,before.id)
  assert.equal(next.since,lines[8].id)
  assert.equal(next.known[0].name,'Лев')
  again.facts[0].explicitKnowledge=true
  again.facts[0].known=null
  assert.equal(accepted(again)[1].known,null)
})
test('knowledge has separate evidence, swipe restores previous version in both review paths',()=>{
  const reveal={...change,op:'reveal',text:before.text,known:[...before.known,{name:'Света',mode:'heard'}]}
  for(const rows of [accepted(draft(6,9,[reveal],[before])),[revise(reveal)]]){
    const row=rows.at(-1),all=[...initial,...rows]
    assert.deepEqual(row.sources,before.sources)
    assert.equal(row.evidence,lines[8].id)
    assert.equal(row.known[1].since,lines[8].id)
    assert.equal(row.since,before.since)
    assert.ok(projection(all,edit(8)).active.includes(before))
    assert.ok(projection(all,edit(2)).stale.has(row.id))
    assert.ok(projection(all,lines).active.includes(row))
  }
})
test('merges and refinements preserve original sources in transcript order',()=>{
  const later={...before,id:uid(),sources:[lines[4].id,lines[5].id]}
  const merged=revise({op:'merge',other:2,quote:'',line:null},[initial[0],later,before])
  assert.deepEqual(merged.sources,[2,4,5].map(n=>lines[n].id))
  assert.equal(merged.since,undefined)
  assert.deepEqual(revise({op:'refine'}).sources,[2,4,8].map(n=>lines[n].id))
})
test('status changes with missing evidence require review and cannot leak via archive',()=>{
  for(const op of ['past','wrong']){
    const row=revise({op}),changed=edit(8)
    const state=projection([initial[0],row],changed)
    assert.ok(state.stale.has(row.id))
    assert.deepEqual(material(state,changed,'Лев',cfg,true),[])
    assert.ok(!projection([initial[0],row],lines).stale.has(row.id))
  }
})
test('relinking an episode cannot silently reactivate a fact whose only source vanished',()=>{
  const rows=accepted(draft(1,5,[{text:'Планы',lines:[2]}]))
  const changed=edit(2)
  const rebound=rebind(projection(rows,changed),rows[0],changed.slice(1,6))
  assert.deepEqual(rebound[1].sources,[])
  assert.ok(projection(rebound,changed).stale.has(rebound[1].id))
})
