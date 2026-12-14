import {test} from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as settle} from 'node:timers/promises'
import {mergeWorkLog,watchWorkLog} from '../src/useLiveWorkLog.ts'

const work=(id,changes={})=>({
  id, title:id, area:'Work', status:'active', updated:'2026-12-14',
  updated_at:'2026-12-14T00:01:00.000Z', summary:'Started', milestones:[], ...changes
})
test('live work replaces base records by ID, orders active updates by time and leaves saved records intact',()=>{
  const base=[work('saved',{next:'To do'}),work('old',{updated:'2026-12-10'})]
  const replacement=work('saved',{status:'done',summary:'Finished'})
  const merged=mergeWorkLog(base,[replacement,work('first'),work('second',{updated_at:'2026-12-14T00:05:00.000Z'})])
  assert.deepEqual(merged.map(w=>w.id),['second','first','old','saved'])
  assert.equal(merged.at(-1),replacement)
  assert.equal(merged.at(-1).next,undefined)
  assert.equal(base[0].next,'To do')
})

async function simulate(run) {
  const browser = new EventTarget()
  const page = Object.assign(new EventTarget(),{visibilityState:'visible'})
  const calls=[],states=[]
  let interval,period
  Object.assign(browser,{
    setTimeout,clearTimeout,
    setInterval(fn,ms){ interval=fn;period=ms;return 1 },
    clearInterval(id){ assert.equal(id,1);interval=undefined }
  })
  const original = globalThis.fetch
  globalThis.document=page
  globalThis.window=browser
  globalThis.fetch=(url,options)=>new Promise(resolve=>calls.push({url,options,resolve}))
  const watch=watchWorkLog(snapshot=>states.push(snapshot))
  const visibility=state=>{page.visibilityState=state;page.dispatchEvent(new Event('visibilitychange'))}
  const tick=()=>interval?.()
  const online=()=>browser.dispatchEvent(new Event('online'))
  const answer=async(index,data)=>{
    calls[index].resolve(data instanceof Response ? data : Response.json(data))
    await settle()
  }
  try { await run({watch,calls,states,period,visibility,tick,online,answer}) }
  finally {
    watch.stop()
    for(const call of calls) call.resolve(Response.json({entries:[]}))
    await settle()
    delete globalThis.window
    delete globalThis.document
    globalThis.fetch=original
  }
}

test('visible polling updates work without republishing unchanged records; stale and post-unmount responses cannot win',()=>simulate(async ({
  calls,states,visibility,period,tick,answer,watch,online
})=>{
  const old=work('new-task')
  const current=work('new-task',{status:'waiting',summary:'Please review',milestones:[{date:'2026-12-14',text:'Ready'}]})
  assert.equal(period,30000)
  assert.equal(calls[0].url,'/api/work-log')
  assert.equal(calls[0].options.credentials,'same-origin')
  assert.equal(calls[0].options.cache,'no-store')
  await answer(0,{entries:[old]})
  void tick()
  await answer(1,{entries:[old]})
  assert.equal(states.length,1)
  void tick()
  visibility('hidden')
  assert.equal(calls[2].options.signal.aborted,true)
  void tick()
  assert.equal(calls.length,3)
  visibility('visible')
  await answer(3,{entries:[current]})
  await answer(2,{entries:[old]})
  assert.equal(states.length,2)
  assert.deepEqual(states.at(-1).ordered.find(w=>w.id===current.id),current)
  online()
  watch.stop()
  await answer(4,{entries:[old]})
  visibility('visible')
  online()
  void tick()
  assert.equal(states.length,2)
  assert.equal(calls.length,5)
}))

test('invalid data and failed requests keep the last valid work; recovering the connection clears stale state',()=>simulate(async ({
  states,tick,answer,online
})=>{
  const existing=work('current')
  await answer(0,{entries:[existing]})
  void tick()
  await answer(1,new Response('Sign in',{status:401}))
  assert.equal(states.at(-1).connection,'stale')
  assert.equal(states.at(-1).ordered,states[0].ordered)
  void tick()
  await answer(2,{entries:[work('changed',{links:[{label:'Invalid',url:'javascript:bad()'}]})]})
  assert.equal(states.length,2)
  online()
  await answer(3,{entries:[existing]})
  assert.equal(states.at(-1).connection,'ready')
  assert.equal(states.at(-1).ordered,states[0].ordered)
}))
