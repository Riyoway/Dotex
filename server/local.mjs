import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { openDatabase } from './database.mjs'
import { requests } from '../worker/requests.mjs'

const port = Number(process.env.DOTEX_PORT ?? '4317')
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('DOTEX_PORT must be 1024–65535')
const host = '127.0.0.1', authority = host + ':' + port, origin = 'http://' + authority
const dbPath = resolve(process.env.DOTEX_DB ?? '.dotex/desk.sqlite')
const dist = fileURLToPath(new URL('../dist/',import.meta.url))
if (!existsSync(join(dist,'index.html'))) throw new Error('Run npm run build first.')
mkdirSync(dirname(dbPath),{recursive:true,mode:0o700})
const db = openDatabase(dbPath)
const token = Buffer.from(process.env.DOTEX_RUNNER_TOKEN ?? '')
if (token.length && token.length < 32) throw new Error('DOTEX_RUNNER_TOKEN must be at least 32 bytes.')
const servicePaths = new Set(['/api/dot-inbox','/api/dot-work-log'])
const mime = {html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',txt:'text/plain',png:'image/png',webmanifest:'application/manifest+json'}
const security = {
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  'Cache-Control':'no-store',
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
}

createServer(async (req,res) => {
  const deny = status => res.writeHead(status,security).end()
  try {
    if (req.headers.host !== authority || !req.url?.startsWith('/') || req.url.startsWith('//')) return deny(403)
    if (req.headers.origin && req.headers.origin !== origin) return deny(403)
    if (['cross-site','same-site'].includes(req.headers['sec-fetch-site'])) return deny(403)
    const url = new URL(req.url, origin)
    if (url.origin !== origin) return deny(403)
    if (url.pathname.startsWith('/api/')) {
      const service = servicePaths.has(url.pathname)
      if (service) {
        const expected = Buffer.concat([Buffer.from('Bearer '),token])
        const actual = Buffer.from(req.headers.authorization ?? '')
        if (!token.length || req.headers.origin || req.headers['sec-fetch-site'] || actual.length !== expected.length || !timingSafeEqual(actual,expected)) return deny(403)
      }
      const headers = new Headers()
      for (const name of ['origin','content-type','content-length']) if (req.headers[name]) headers.set(name,req.headers[name])
      if (service) headers.set('x-desk-service','1')
      else headers.set('oai-authenticated-user-id','local-owner')
      const body = ['GET','HEAD'].includes(req.method) ? undefined : Readable.toWeb(req)
      const response = await requests(new Request(url,{method:req.method,headers,body,...(body?{duplex:'half'}:{})}),{DB:db,APP_ORIGIN:origin})
      res.writeHead(response.status,{...security,...Object.fromEntries(response.headers)})
      return res.end(Buffer.from(await response.arrayBuffer()))
    }
    if (!['GET','HEAD'].includes(req.method)) return deny(405)
    const path = url.pathname === '/' ? '/index.html' : url.pathname
    if (!/^\/(?:assets\/)?[a-zA-Z0-9_.-]+\.(?:html|js|css|svg|txt|png|webmanifest)$/.test(path)) return deny(404)
    const file = join(dist,path)
    if (!existsSync(file)) return deny(404)
    const contentType = mime[path.split('.').at(-1)]
    res.writeHead(200,{...security,'Content-Type':contentType.startsWith('image/') ? contentType : contentType+'; charset=utf-8'})
    return res.end(req.method === 'HEAD' ? undefined : readFileSync(file))
  } catch {
    if (!res.headersSent) deny(500)
    else res.end()
  }
}).listen(port,host,() => console.log('Dotex: '+origin))
