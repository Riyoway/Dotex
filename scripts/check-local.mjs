import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'

const data = mkdtempSync(join(tmpdir(),'dotex-test-'))
const token = randomBytes(32).toString('hex')
const port = process.env.DOTEX_TEST_PORT ?? '14317'
const origin = 'http://127.0.0.1:'+port
const env = {...process.env,DOTEX_PORT:port,DOTEX_DB:join(data,'desk.sqlite'),DOTEX_RUNNER_TOKEN:token}
let child
async function start() {
  child = spawn(process.execPath,['server/local.mjs'],{env,stdio:['ignore','pipe','inherit']})
  await new Promise((resolve,reject)=>{
    child.stdout.once('data',resolve)
    child.once('error',reject)
    child.once('exit',code=>reject(new Error('Test server exited: '+code)))
  })
}
async function stop() {
  if (child && child.exitCode===null && child.signalCode===null) {
    const exited=new Promise(resolve=>child.once('exit',resolve))
    child.kill()
    await exited
  }
}
async function call(path,{body,runner=false,headers={}}={}) {
  const result=await fetch(origin+path,{
    headers:{...(runner?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{}),...headers},
    ...(body?{method:'POST',body:JSON.stringify(body)}:{})
  })
  return {status:result.status,data:await result.json().catch(()=>null)}
}
try {
  await start()
  assert.equal((await fetch(origin)).status,200)
  assert.equal((await call('/api/dot-inbox')).status,403)
  assert.equal((await call('/api/work-log',{headers:{origin:'https://other.example'}})).status,403)
  assert.deepEqual((await call('/api/work-log')).data.entries,[])
  const id=randomUUID()
  const url='/api/requests?thread='+id
  assert.equal((await call('/api/requests',{body:{id,title:'Example',body:'依頼の内容'},headers:{origin}})).status,201)
  assert.equal((await call('/api/dot-inbox',{runner:true})).data.requests[0].id,id)
  assert.equal((await call('/api/dot-inbox',{runner:true,body:{id,status:'running'}})).status,200)
  assert.deepEqual((await call('/api/dot-inbox?context='+id,{runner:true})).data.previous,[])
  assert.equal((await call('/api/dot-inbox',{runner:true,body:{id,status:'done',receipt:'確認した結果'}})).status,200)
  const entry={id:'example',title:'Example',area:'General',status:'done',updated:'2026-01-01',updated_at:'2026-01-01T00:00:00.000Z',summary:'確認した結果',milestones:[]}
  assert.equal((await call('/api/dot-work-log',{runner:true,body:entry})).status,200)
  await stop()
  await setTimeout(50)
  await start()
  assert.equal((await call(url)).data.requests[0].receipt,'確認した結果')
  assert.deepEqual((await call('/api/work-log')).data.entries,[entry])
  console.log('Local smoke test passed: fresh install, queue round trip, work log, authorization, restart persistence.')
} finally {
  await stop()
  rmSync(data,{recursive:true,force:true})
}
