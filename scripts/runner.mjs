import { readFileSync } from 'node:fs'
const token = process.env.DOTEX_RUNNER_TOKEN
const port = Number(process.env.DOTEX_PORT ?? '4317')
if (!token || Buffer.byteLength(token)<32) throw new Error('Set DOTEX_RUNNER_TOKEN (minimum 32 bytes).')
if (!Number.isInteger(port)||port<1024||port>65535) throw new Error('Invalid DOTEX_PORT.')
const [command,id,status,...tail] = process.argv.slice(2)
const inbox = '/api/dot-inbox'
let path = inbox, body
switch (command) {
  case 'list': break
  case 'claim': body = {id,status:'running'}; break
  case 'context': path += '?context='+encodeURIComponent(id ?? ''); break
  case 'finish':
    if (!['done','waiting','failed'].includes(status)) throw new Error('Specify done, waiting or failed.')
    body = {id,status,receipt:tail.length ? tail.join(' ') : readFileSync(0,'utf8')}; break
  case 'work': path='/api/dot-work-log'; body=JSON.parse(readFileSync(0,'utf8')); break
  default: throw new Error('Commands: list | claim ID | context ID | finish ID STATUS [TEXT] | work < entry.json')
}
if (['claim','finish','context'].includes(command)&&!id) throw new Error('Missing request ID.')
const result = await fetch('http://127.0.0.1:'+port+path,{
  redirect:'error',signal:AbortSignal.timeout(10000),
  headers:{authorization:'Bearer '+token,...(body?{'content-type':'application/json'}:{})},
  ...(body?{method:'POST',body:JSON.stringify(body)}:{})
})
const data=await result.json()
console.log(JSON.stringify(data,null,2))
if(!result.ok) process.exitCode=1
