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
  const page = await fetch(origin)
  assert.equal(page.status,200)
  const html = await page.text()
  assert.match(html,/rel="icon" href="\/dotex-favicon\.svg"/)
  assert.match(html,/rel="apple-touch-icon" href="\/dotex-icon-180\.png"/)
  const mark = await fetch(origin+'/dotex-favicon.svg')
  assert.equal(mark.headers.get('content-type'),'image/svg+xml')
  assert.match(await mark.text(),/<svg[\s>]/)
  const manifest = await fetch(origin+'/dotex.webmanifest')
  assert.match(manifest.headers.get('content-type'),/^application\/manifest\+json/)
  const meta = await manifest.json()
  assert.equal(meta.id,'/')
  assert.equal(meta.start_url,'/')
  assert.equal(meta.display,'standalone')
  for (const {src,sizes} of [...meta.icons,{src:'/dotex-icon-180.png',sizes:'180x180'},{src:'/dotex-favicon-16.png',sizes:'16x16'},{src:'/dotex-favicon-32.png',sizes:'32x32'}]) {
    const icon = await fetch(origin+src)
    assert.equal(icon.headers.get('content-type'),'image/png')
    const bytes = Buffer.from(await icon.arrayBuffer())
    assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
    assert.equal(bytes.readUInt32BE(16)+'x'+bytes.readUInt32BE(20),sizes)
  }
  assert.equal((await call('/api/dot-inbox')).status,403)
  assert.equal((await call('/api/work-log',{headers:{origin:'https://other.example'}})).status,403)
  assert.deepEqual((await call('/api/work-log')).data.entries,[])
  const id=randomUUID()
  const url='/api/requests?thread='+id
  assert.equal((await call('/api/requests',{body:{id,title:'Example',body:'依頼の内容',requested_model:'gpt-6.3-astra',requested_effort:'persistent'},headers:{origin}})).status,201)
  const queued=(await call('/api/dot-inbox',{runner:true})).data.requests[0]
  assert.equal(queued.id,id)
  assert.equal(queued.status,'queued')
  assert.equal(queued.requested_model,'gpt-6.3-astra')
  assert.equal(queued.requested_effort,'persistent')
  assert.equal((await call(url)).data.requests[0].started_at,null)
  assert.equal((await call('/api/dot-inbox',{runner:true,body:{id,status:'running'}})).status,200)
  const claimed=(await call(url)).data.requests[0]
  assert.equal(claimed.status,'running')
  assert.ok(Number.isFinite(Date.parse(claimed.started_at)))
  assert.deepEqual((await call('/api/dot-inbox?context='+id,{runner:true})).data.previous,[])
  assert.equal((await call('/api/dot-inbox',{runner:true,body:{id,status:'done',receipt:'確認した結果'}})).status,200)
  const entry={id:'example',title:'Example',area:'General',status:'done',updated:'2026-01-01',updated_at:'2026-01-01T00:00:00.000Z',summary:'確認した結果',milestones:[]}
  assert.equal((await call('/api/dot-work-log',{runner:true,body:entry})).status,200)
  await stop()
  await setTimeout(50)
  await start()
  const answered=(await call(url)).data.requests[0]
  assert.equal(answered.started_at,claimed.started_at)
  assert.equal(answered.receipt,'確認した結果')
  assert.deepEqual((await call('/api/work-log')).data.entries,[entry])
  console.log('Local smoke test passed: PWA assets, queue and model round trip, real claim timestamps, work log, authorization, restart persistence.')
} finally {
  await stop()
  rmSync(data,{recursive:true,force:true})
}
