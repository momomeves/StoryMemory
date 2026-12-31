import test from 'node:test'
import assert from 'node:assert/strict'
import {MemoryDB} from '../server/index.mjs'
import {defaults,uid,transcript,projection,rangeFor,parseDraft,accepted,archived,material,fact,
  updateHidden,rebind,clearedRows,resetRows} from '../memory.js'

function scenario(){
  const chat=Array.from({length:21},(_,i)=>({name:'Лена',mes:'Сообщение '+i,send_date:i,is_system:i===0}))
  const lines=transcript(chat)
  const rows=accepted(parseDraft(JSON.stringify({episode:'Поездка',facts:[{text:'Факт',lines:[1,3]}]}),lines,[],defaults))
  rows.push({...fact(),text:'Вручную'})
  return {chat,rows,lines}
}
function reconcile(chat,rows,keep=5){
  const lines=transcript(chat),state=projection(rows,lines)
  return updateHidden(chat,lines,archived(state,lines,{keep}))
}
test('20 messages, keep 5, archive survives reload without hiding an extra 15',()=>{
  const {chat,rows,lines}=scenario()
  assert.equal(reconcile(chat,rows).length,15)
  const copy=JSON.parse(JSON.stringify(chat))
  assert.deepEqual(transcript(copy),lines)
  assert.equal(projection(rows,transcript(copy)).covered.size,20)
  assert.equal(reconcile(copy,rows).length,0)
  assert.equal(copy.filter(m=>!m.is_system).length,5)
  copy.push({mes:'Новая реплика'})
  assert.deepEqual(rangeFor('',transcript(copy),projection(rows,transcript(copy))).map(l=>l.no),[21])
  assert.equal(reconcile(copy,rows,10).length,5)
  assert.equal(reconcile(copy,rows,0).length,10)
  assert.equal(copy.at(-1).is_system,undefined)
  assert.equal(reconcile(copy,[]).length,20)
  assert.ok(copy[0].is_system)
  assert.equal(copy.filter(m=>m.is_system).length,1)
})
test('pins, manual hide and manual unhide survive archiving and deletion',()=>{
  const {chat,rows}=scenario()
  chat[5].extra={pinned:true}
  assert.equal(reconcile(chat,rows).length,14)
  chat[2].is_system=false
  reconcile(chat,rows)
  reconcile(chat,rows)
  assert.equal(chat[2].is_system,false)
  assert.equal(chat[5].is_system,false)
  chat[2].is_system=true
  reconcile(chat,[])
  assert.deepEqual(chat.filter(m=>m.is_system).map(m=>m.send_date),[0,2])
})
test('invalidated sources stay in the library, outside context, until explicit review',()=>{
  const {chat,rows}=scenario()
  reconcile(chat,rows)
  chat[3].mes='Правка'
  reconcile(chat,rows)
  const lines=transcript(chat),state=projection(rows,lines)
  assert.equal(state.records.length,3)
  assert.equal(state.stale.size,2)
  assert.deepEqual(material(state,lines,'Лена',defaults).map(r=>r.text),['Вручную'])
  assert.equal(chat.filter(m=>m.is_system).length,1)
  const rebound=rebind(state,rows[0],rangeFor('1-20',lines,state))
  assert.equal(rebound[1].sources.length,1)
  assert.equal(projection(rebound,lines).stale.size,0)
  assert.equal(reconcile(chat,rebound).length,15)
  assert.equal(reconcile(chat,[{...rebound[0],off:true},rebound[1]]).length,15)
})
test('clear and undo include previously hidden facts, keep earlier deletions and isolate branches',t=>{
  for(const bulk of [false,true]){
    const db=new MemoryDB(':memory:'),id=uid(),branch=uid()
    t.after(()=>db.close())
    const {rows,lines}=scenario()
    rows.push({...fact(),text:'Уже удалено',deleted:true})
    rows[1].off=true
    db.commit(id,0,rows)
    db.read(branch,{id,rev:1})
    if(bulk) db.commit(id,1,Array.from({length:256},()=>({...fact(),text:'Дополнение'})))
    const snapshot=db.read(id),rev=snapshot.rev
    const doc={id,rev,state:projection(snapshot.rows,lines)}
    if(bulk) db.reset(id,rev,false)
    else db.commit(id,rev,resetRows(doc,false))
    const after=db.read(id),undo=clearedRows(after.rows,id,after.rev)
    assert.equal(projection(after.rows,lines).records.length,0)
    assert.equal(undo.length,snapshot.rows.length-1)
    assert.equal(clearedRows(after.rows,branch,after.rev).length,0)
    assert.equal(projection(db.read(branch).rows,lines).records.length,3)
    assert.deepEqual(db.reset(id,rev,true),{error:'conflict'})
    if(bulk) db.reset(id,after.rev,true)
    else db.commit(id,after.rev,resetRows({undo},true))
    const restored=db.read(id)
    assert.equal(projection(restored.rows,lines).records.length,undo.length)
    assert.equal(restored.rows.find(r=>r.text==='Уже удалено').deleted,true)
    assert.equal(restored.rows.find(r=>r.id===rows[1].id).off,true)
    db.reset(id,restored.rev,false)
    db.commit(id,restored.rev+1,[{...fact(),text:'Новый факт'}])
    assert.throws(()=>db.reset(id,restored.rev+2,true))
    assert.equal(clearedRows(db.read(id).rows,id,restored.rev+2).length,0)
  }
})
