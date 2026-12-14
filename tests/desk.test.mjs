import { test } from 'node:test'
import assert from 'node:assert/strict'
import { STORAGE, appendText, conversation, dropTopic, initial, loadData, makeTopic, parse,
  removeTask, saveData, saveTask, search, service, taskLine, updateTopic, visibleTasks } from '../src/model.ts'

const item = { id:'workitem', title:'確認', detail:'README の見直し', status:'todo' }
function setup() {
  const d = initial()
  const a = d.topics[0], b = makeTopic('別の話題')
  return { d: { ...d, topics:[a,b] }, a, b }
}

test('Starts with a clean local inbox and no live URLs', () => {
  const data = initial()
  assert.equal(data.topics.length,1)
  const first = data.topics[0]
  assert.equal(first.id,data.selected)
  assert.deepEqual([first.link,first.draft,first.notes,first.tasks.length],['','','',0])
  assert.deepEqual(parse(JSON.stringify(data)),data)
})
test('Allows only known conversation URL shapes without altering draft or query parameters', () => {
  const examples = {
    'https://chatgpt.com/dots?id=sample~one':'Dot',
    'https://chatgpt.com/dots/sample':'Dot',
    'https://chatgpt.com/c/sample-123':'ChatGPT',
    'https://chatgpt.com/share/example':'ChatGPT',
    'https://chatgpt.com/g/g-example/c/test':'ChatGPT',
    'https://chat.openai.com/c/abc':'ChatGPT',
    'https://chatgpt.com/work/threads/example':'Work',
    'https://chatgpt.com/codex/tasks/task_example':'Work',
    'https://work.chatgpt.com/t/example':'Work'
  }
  for (const [input,provider] of Object.entries(examples)) {
    assert.equal(conversation('  ' + input + '  '),input)
    assert.equal(service(input),provider)
  }
  assert.equal(conversation('  '),'')
})
test('Rejects protocols, untrusted URLs, redirects, embedded prompts and credentials', () => {
  for (const raw of [
    'http://chatgpt.com/c/demo','https://chatgpt.com.evil.invalid/c/demo',
    ' https://chatgpt.com@evil.invalid/dots ','javascript:alert(1)',
    'https://chatgpt.com/auth/login','https://chatgpt.com/c/sample?access_token=secret',
    'https://chatgpt.com/dots?q=send','https://chatgpt.com/dots?PROMPT=abc',
    'https://chatgpt.com/work/thread?redirect_uri=x','https://chatgpt.com/c/a#token=abc',
    'https://user@example.invalid','https://chatgpt.com:8000/c/abc',
    'https://chatgpt.com/c/example/path','https://chatgpt.com/c/a b','https://chatgpt.com/c/a\nb',
    'https://chatgpt.com/c/'+'a'.repeat(4096)
  ]) assert.equal(conversation(raw),null,raw)
})
test('Independent topics keep independent drafts, notes and pinned URLs across reload', () => {
  const {d,a,b} = setup()
  const first = updateTopic(d,a.id,{ draft:'一つ目', link:'https://chatgpt.com/dots?id=first',notes:'メモ１' })
  const second = updateTopic(first,b.id,{ draft:'二つ目', link:'https://chatgpt.com/c/second',notes:'メモ２' })
  const loaded = parse(JSON.stringify({...second,selected:b.id}))
  assert.equal(loaded.selected,b.id)
  assert.deepEqual(loaded.topics.map(t => [t.draft,t.link,t.notes]), [
    ['一つ目','https://chatgpt.com/dots?id=first','メモ１'],['二つ目','https://chatgpt.com/c/second','メモ２']
  ])
  assert.equal(d.topics[0].draft,'')
})
test('Task CRUD, status filters, move, delete, and global view work without a URL', () => {
  const {d,a,b} = setup()
  const added = saveTask(d,a.id,item)
  const other = saveTask(added,b.id,{...item,id:'other',title:'別件',status:'active'})
  assert.equal(visibleTasks(other.topics,'all').length,2)
  assert.equal(visibleTasks([other.topics[0]],'active').length,0)
  assert.equal(visibleTasks(other.topics,'active')[0].task.title,'別件')
  const revised = saveTask(other,a.id,{...item,title:'変更済',status:'done'})
  assert.equal(visibleTasks(revised.topics,'todo').length,0)
  assert.equal(visibleTasks(revised.topics,'done')[0].task.title,'変更済')
  assert.equal(visibleTasks(revised.topics,'all').length,2)
  const moved = saveTask(revised,b.id,item)
  assert.equal(moved.topics[0].tasks.length,0)
  assert.equal(moved.topics[1].tasks.length,2)
  assert.equal(saveTask(moved,'not-a-topic',item),moved)
  const removed = removeTask(moved,moved.topics[1],item.id)
  assert.equal(visibleTasks(removed.topics,'all')[0].task.id,'other')
  assert.equal(visibleTasks(removed.topics,'all').length,1)
  assert.equal(removed.topics[0].draft,'')
  assert.equal(removed.topics[1].draft,'')
})
test('Appending a task preserves the existing draft, includes details once and leaves task untouched', () => {
  const expected = '先に確認\n・確認\nREADME の見直し'
  assert.equal(appendText('先に確認',taskLine(item)),expected)
  assert.equal(appendText('先に確認\n',taskLine(item)),expected)
  assert.equal(appendText('',taskLine({...item,detail:''})),'・確認')
  assert.equal(item.status,'todo')
})
test('Topic deletion selects another topic or creates a fresh inbox', () => {
  const {d,a,b} = setup()
  assert.equal(dropTopic(d,b.id).selected,a.id)
  const switched = dropTopic(d,a.id)
  assert.equal(switched.selected,b.id)
  const empty = dropTopic(switched,b.id)
  assert.equal(empty.topics.length,1)
  assert.notEqual(empty.selected,a.id)
  assert.notEqual(empty.selected,b.id)
  assert.deepEqual(parse(JSON.stringify(empty)),empty)
})
test('Japanese normalized search reaches matching drafts, notes, task details and topics', () => {
  const {d,a,b} = setup()
  const all = saveTask(updateTopic(d,a.id,{draft:'下書き\n参照先',notes:'トピック'}),b.id,item)
  assert.equal(search(all,'ｒｅａｄｍｅ')[0].task.id,item.id)
  assert.equal(search(all,'ﾄﾋﾟｯｸ')[0].panel,'notes')
  assert.equal(search(all,'参照')[0].panel,'draft')
  assert.equal(search(all,'別の')[0].topic.id,b.id)
  assert.equal(search(all,'').length,2)
  assert.equal(search(all,'該当なし').length,0)
})
test('Rejects malformed records, duplicated identifiers and untrusted restored URLs', () => {
  const {d,a} = setup()
  for (const data of [
    null,{}, { ...d,version:2 },{ ...d, selected:'missing' },{ ...d, topics:[a,a] },
    updateTopic(d,a.id,{link:'javascript:alert(1)'}),updateTopic(d,a.id,{tasks:[item,item]}),
    updateTopic(d,a.id,{tasks:[{...item,status:'error'}]}),updateTopic(d,a.id,{icon:'unknown'})
  ]) assert.throws(() => parse(JSON.stringify(data)))
})
test('Storage reload, conflicts, malformed data, quota and unavailable storage fail safely', () => {
  let value = null
  const storage = {
    getItem(key) { assert.equal(key,STORAGE); return value },
    setItem(key,newValue) { assert.equal(key,STORAGE); value = newValue }
  }
  globalThis.window = { localStorage:storage }
  try {
    const start = loadData()
    const next = updateTopic(start.data,start.data.selected,{notes:'編集済み'})
    const saved = saveData(start,next)
    assert.equal(saved.problem,null)
    assert.deepEqual(loadData().data,next)
    assert.equal(saveData(start,start.data).problem,'changed')
    assert.deepEqual(loadData().data,next)
    value = 'not json'
    const broken = loadData()
    assert.equal(broken.problem,'invalid')
    saveData(broken,next)
    assert.equal(value,'not json')
    value = saved.raw
    storage.setItem = () => { throw new DOMException('Quota','QuotaExceededError') }
    assert.equal(saveData(saved,next).problem,'full')
    storage.getItem = () => { throw new DOMException('Denied','SecurityError') }
    assert.equal(loadData().problem,'unavailable')
    assert.equal(saveData(saved,next).problem,'unavailable')
  } finally { delete globalThis.window }
})
