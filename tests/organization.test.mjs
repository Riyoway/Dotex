import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupOf, keyOf, planMove, rowsFor, updateRows } from '../src/organization.ts'

const thread=(id,project_id=null,pinned=false,position=null)=>({id,title:id,project_id,pinned,position,updated_at:'2026-12-14'})
const project=(id,pinned=false,position=null)=>({id,title:id,pinned,position})
test('dragging a chat into a project preserves its identity and leaves unrelated folders unchanged',()=>{
  const threads=[thread('one'),thread('two','first'),thread('other','second',false,55)]
  const rows=rowsFor(threads,[project('first'),project('second')])
  const move=planMove(rows,rows.find(r=>r.id==='one'),{group:'first'})
  const after=updateRows(threads,'thread',move)
  assert.equal(after[0].project_id,'first')
  assert.ok(after[0].position>after[1].position)
  assert.deepEqual(after[2],threads[2])
})
test('pinning a chat preserves the folder that it returns to when unpinned',()=>{
  let threads=[thread('one','first')]
  const projects=[project('first')]
  let rows=rowsFor(threads,projects)
  threads=updateRows(threads,'thread',planMove(rows,rows[0],{group:'pinned'}))
  assert.equal(threads[0].project_id,'first')
  rows=rowsFor(threads,projects)
  assert.equal(groupOf(rows[0]),'pinned')
  threads=updateRows(threads,'thread',planMove(rows,rows[0],{group:'first'}))
  assert.equal(threads[0].project_id,'first')
  assert.equal(threads[0].pinned,false)
})
test('projects can reorder but cannot be dropped into a chat group',()=>{
  const projects=[project('one',false,100),project('two',false,200)]
  const rows=rowsFor([],projects)
  const target={group:'projects',anchor:keyOf(rows[0]),side:'before'}
  const after=rowsFor([],updateRows(projects,'project',planMove(rows,rows[1],target)))
  assert.deepEqual(after.map(r=>r.id),['two','one'])
  assert.deepEqual(planMove(rows,rows[0],{group:'chats'}),[])
  assert.deepEqual(planMove(rows,rows[0],{group:'projects',anchor:keyOf(rows[0]),side:'before'}),[])
})
test('mixed pinned rows reorder together, preserving project members and the chat’s home',()=>{
  const projects=[project('p',true,512),project('q')]
  const chats=[thread('c','q',true,1024),thread('nested','p')]
  const rows=rowsFor(chats,projects)
  const item=rows.find(r=>r.id==='c')
  const patches=planMove(rows,item,{group:'pinned',anchor:'project:p',side:'before'})
  const after=rowsFor(updateRows(chats,'thread',patches),updateRows(projects,'project',patches))
  assert.deepEqual(after.filter(r=>r.pinned).map(keyOf),['thread:c','project:p'])
  assert.equal(after.find(r=>r.id==='c').project_id,'q')
  assert.equal(groupOf(after.find(r=>r.id==='nested')),'p')
})
test('moving down across tied rows rebalances that group into distinct integer slots',()=>{
  const chats=[thread('a',null,false,1),thread('b',null,false,1),thread('c',null,false,1),thread('child','project')]
  const rows=rowsFor(chats,[project('project')])
  const patches=planMove(rows,rows[0],{group:'chats',anchor:'thread:b',side:'after'})
  assert.ok(patches.every(p=>p.kind==='thread' && Number.isSafeInteger(p.position) && p.id!=='child'))
  const ordered=rowsFor(updateRows(chats,'thread',patches),[]).filter(r=>groupOf(r)==='chats')
  assert.deepEqual(ordered.map(r=>r.id),['b','a','c'])
  assert.equal(new Set(ordered.map(r=>r.position)).size,3)
})
test('moving to Chats clears pinned and project membership; stale targets and no-ops issue no patch',()=>{
  const chats=[thread('a','p',true,1), thread('b'),thread('c')]
  const rows=rowsFor(chats,[project('p')])
  const patches=planMove(rows,rows[0],{group:'chats',anchor:'thread:b',side:'before'})
  const moved=updateRows(chats,'thread',patches)[0]
  assert.equal(moved.pinned,false)
  assert.equal(moved.project_id,null)
  assert.deepEqual(planMove(rows,rows[0],{group:'missing-project'}),[])
  assert.deepEqual(planMove(rows,rows[0],{group:'chats',anchor:'thread:removed'}),[])
  assert.deepEqual(planMove(rows,rows[1],{group:'chats',anchor:'thread:c',side:'before'}),[])
})
