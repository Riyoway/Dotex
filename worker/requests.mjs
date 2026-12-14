const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const states = ['running','done','waiting','failed']
const efforts = {
  'gpt-6.2-sol': ['low','medium','high','xhigh','max','ultra'],
  'gpt-6.3-astra': ['low','medium','high','xhigh','max','ultra','persistent']
}
const text = (value,max) => typeof value === 'string' ? value.trim().slice(0,max+1) : ''
const json = (value, status = 200) => Response.json(value, { status, headers: {'cache-control':'no-store','x-content-type-options':'nosniff'} })
const error = (code,status) => json({error:code},status)

async function boundedJSON(request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new Error('content_type')
  if (Number(request.headers.get('content-length')) > 18000) throw new Error('too_large')
  if (!request.body) throw new Error('empty')
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let size=0, result=''
  try {
    for (;;) {
      const {done,value}=await reader.read()
      if (done) break
      size+=value.byteLength
      if(size>18000){await reader.cancel();throw new Error('too_large')}
      result+=decoder.decode(value,{stream:true})
    }
    const value=JSON.parse(result+decoder.decode())
    if(!value||typeof value!=='object'||Array.isArray(value)) throw new Error('invalid')
    return value
  } finally { reader.releaseLock() }
}
const fields = 'id, title, body, status, receipt, created_at, updated_at, COALESCE(thread_id,id) AS thread_id, requested_model, requested_effort'

const browserFields=fields+', started_at'
const projectFields='id,title,pinned,position'
const threadFields='id,title,updated_at,project_id,pinned,position'
const uuid=value=>typeof value==='string'&&idPattern.test(value)
const ranked='pinned DESC, position IS NULL, position ASC'
const present=(row)=>({...row,pinned:Boolean(row.pinned)})
function layoutFields(payload, allowed, create=false){
  if(Object.keys(payload).some(key=>!allowed.includes(key)))return null
  const data={}
  if(create||Object.hasOwn(payload,'title')){
    const title=text(payload.title,100)
    if(!title||title.length>100)return null
    data.title=title
  }
  if(Object.hasOwn(payload,'project_id')){
    if(payload.project_id!==null&&!uuid(payload.project_id))return null
    data.project_id=payload.project_id
  }
  if(Object.hasOwn(payload,'pinned')){
    if(typeof payload.pinned!=='boolean')return null
    data.pinned=Number(payload.pinned)
  }
  if(Object.hasOwn(payload,'position')){
    if(payload.position!==null&&(!Number.isFinite(payload.position)||payload.position<0||payload.position>Number.MAX_SAFE_INTEGER))return null
    data.position=payload.position
  }
  return Object.keys(data).length?data:null
}
const projectsFor=async(db,user)=>(await db.prepare('SELECT '+projectFields+' FROM desk_projects WHERE owner_id=? ORDER BY '+ranked+', rowid DESC').bind(user).all()).results.map(present)

async function createLayout(request,db,user,isProject){
  let payload
  try{payload=await boundedJSON(request)}catch{return error('invalid',400)}
  const allowed=['id','title','pinned','position',...(isProject?[]:['project_id'])]
  const data=layoutFields(payload,allowed,true),id=payload.id
  if(!uuid(id)||!data)return error('invalid',400)
  const position=data.position??null,pinned=data.pinned??0,project=data.project_id??null
  let result,row
  if(isProject){
    result=await db.prepare('INSERT OR IGNORE INTO desk_projects (id,owner_id,title,pinned,position) VALUES (?,?,?,?,?)').bind(id,user,data.title,pinned,position).run()
    row=await db.prepare('SELECT '+projectFields+' FROM desk_projects WHERE owner_id=? AND id=?').bind(user,id).first()
  }else{
    const now=new Date().toISOString()
    result=await db.prepare(
      "INSERT OR IGNORE INTO web_requests (id,owner_id,title,body,status,created_at,updated_at,thread_id,project_id,pinned,position,is_blank_thread) "+
      "SELECT ?,?,?,'','done',?,?,?,?,?,?,1 WHERE (? IS NULL OR EXISTS (SELECT 1 FROM desk_projects WHERE owner_id=? AND id=?))"
    ).bind(id,user,data.title,now,now,id,project,pinned,position,project,user,project).run()
    if(!result.meta.changes&&project!==null&&!(await db.prepare('SELECT id FROM desk_projects WHERE owner_id=? AND id=?').bind(user,project).first()))return error('not_found',404)
    row=await db.prepare('SELECT '+threadFields+' FROM web_requests WHERE owner_id=? AND id=? AND is_blank_thread=1').bind(user,id).first()
  }
  if(!row||row.title!==data.title||row.pinned!==pinned||row.position!==position||(!isProject&&row.project_id!==project))return error('conflict',409)
  return json({[isProject?'project':'thread']:present(row)},result.meta.changes?201:200)
}

async function reorderLayout(request,db,user){
  let payload
  try{payload=await boundedJSON(request)}catch{return error('invalid',400)}
  const items=payload.items
  if(Object.keys(payload).length!==1||!Array.isArray(items)||!items.length||items.length>100)return error('invalid',400)
  const ids=new Set(),records=[]
  for(const item of items){
    if(!item||typeof item!=='object'||Array.isArray(item))return error('invalid',400)
    const {kind,id,...fields}=item
    if(!uuid(id)||!['project','thread'].includes(kind)||ids.has(kind+id)||!Object.hasOwn(fields,'position'))return error('invalid',400)
    const values=layoutFields(fields,['position','pinned',...(kind==='thread'?['project_id']:[])])
    if(!values)return error('invalid',400)
    ids.add(kind+id)
    records.push({kind,id,...values})
  }
  // Every update checks the entire set up front. With D1's transactional
  // batch, any missing/foreign target turns both table updates into no-ops.
  const cte=
    "WITH layout AS (SELECT value AS item,json_extract(value,'$.kind') AS kind,json_extract(value,'$.id') AS id FROM json_each(?1)), "+
    "valid AS (SELECT NOT EXISTS (SELECT 1 FROM layout AS l WHERE "+
    "(l.kind='project' AND NOT EXISTS(SELECT 1 FROM desk_projects p WHERE p.owner_id=?2 AND p.id=l.id)) OR "+
    "(l.kind='thread' AND NOT EXISTS(SELECT 1 FROM web_requests w WHERE w.owner_id=?2 AND w.id=l.id AND COALESCE(w.thread_id,w.id)=w.id)) OR "+
    "(json_extract(l.item,'$.project_id') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM desk_projects p WHERE p.owner_id=?2 AND p.id=json_extract(l.item,'$.project_id'))))) "
  const payloadJSON=JSON.stringify(records)
  const updates=['project','thread'].filter(kind=>records.some(row=>row.kind===kind)).map(kind=>{
    const table=kind==='project'?'desk_projects':'web_requests'
    const source=" FROM layout WHERE kind='"+kind+"' AND id=target.id"
    const fields=['position','pinned',...(kind==='thread'?['project_id']:[])]
    const set=fields.map(key=>key+"=CASE WHEN (SELECT json_type(item,'$."+key+"')"+source+") IS NULL THEN target."+key+" ELSE (SELECT json_extract(item,'$."+key+"')"+source+") END")
    return db.prepare(cte+"UPDATE "+table+" AS target SET "+set.join(',')+
      " WHERE target.owner_id=?2 AND (SELECT * FROM valid) AND target.id IN (SELECT id FROM layout WHERE kind='"+kind+"')").bind(payloadJSON,user)
  })
  const results=await db.batch(updates)
  return results.reduce((count,result)=>count+result.meta.changes,0)===records.length?json({updated:true}):error('not_found',404)
}

const workDate=/^\d{4}-\d{2}-\d{2}$/
const workId=/^[a-z0-9][a-z0-9-]{0,64}$/
function normalizeWork(entry) {
  if(Object.keys(entry).some(key=>!['id','title','area','status','updated','updated_at','summary','next','milestones','links'].includes(key)))return null
  if(typeof entry.id!=='string'||!workId.test(entry.id)||!['active','waiting','done'].includes(entry.status))return null
  const title=text(entry.title,120),area=text(entry.area,48),summary=text(entry.summary,750),next=text(entry.next,500)
  if(!title||!area||!summary||title.length>120||area.length>48||summary.length>750||next.length>500)return null
  const updatedAt=new Date(typeof entry.updated_at==='string'?entry.updated_at:'')
  if(!Number.isFinite(updatedAt.getTime())||updatedAt.toISOString()!==entry.updated_at||!workDate.test(entry.updated))return null
  if(!Array.isArray(entry.milestones)||entry.milestones.length>12)return null
  const milestones=[]
  for(const step of entry.milestones) {
    if(!step||typeof step!=='object'||!workDate.test(step.date))return null
    const detail=text(step.text,360)
    if(!detail||detail.length>360)return null
    milestones.push({date:step.date,text:detail})
  }
  const links=[]
  if(entry.links!==undefined) {
    if(!Array.isArray(entry.links)||entry.links.length>5)return null
    for(const link of entry.links) {
      const label=text(link?.label,100)
      if(!label||label.length>100||typeof link?.url!=='string'||link.url.length>1024)return null
      let url
      try{url=new URL(link.url)}catch{return null}
      if(url.protocol!=='https:'||url.username||url.password)return null
      links.push({label,url:url.href})
    }
  }
  return {id:entry.id,title,area,status:entry.status,updated:entry.updated,updated_at:entry.updated_at,summary,...(next?{next}:{}),milestones,...(links.length?{links}:{})}
}

async function liveWorkLog(request,db,user,route) {
  if(route==='/api/work-log'){
    if(!user)return error('sign_in',401)
    if(request.method!=='GET')return error('method',405)
    const {results}=await db.prepare('SELECT payload FROM desk_work_log ORDER BY updated_at DESC LIMIT 100').all()
    return json({entries:results.map(row=>JSON.parse(row.payload))})
  }
  // Same owner-only Sites dispatch as the inbox; ordinary visitors cannot post.
  if(user||request.headers.get('x-desk-service')!=='1'||request.headers.has('origin'))return error('forbidden',403)
  if(request.method!=='POST')return error('method',405)
  let input
  try{input=await boundedJSON(request)}catch{return error('invalid',400)}
  const entry=normalizeWork(input)
  if(!entry)return error('invalid',400)
  const q=await db.prepare(
    'INSERT INTO desk_work_log(id, updated_at, payload) VALUES(?,?,?) '+
    'ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at, payload=excluded.payload '+
    'WHERE excluded.updated_at>desk_work_log.updated_at'
  ).bind(entry.id,entry.updated_at,JSON.stringify(entry)).run()
  return json({id:entry.id,updated:q.meta.changes===1})
}

export async function requests(request, env) {
  const url = new URL(request.url)
  const origin = env.APP_ORIGIN ?? url.origin
  const route = url.pathname
  const user = request.headers.get('oai-authenticated-user-id')
  if (!env.DB) return error('unavailable',503)
  const db=env.DB
  if(route==='/api/work-log'||route==='/api/dot-work-log')return liveWorkLog(request,db,user,route)
  if(route==='/api/organizer'){
    if(!user)return error('sign_in',401)
    if(request.method!=='PATCH')return error('method',405)
    if(request.headers.get('origin')!==origin)return error('origin',403)
    return reorderLayout(request,db,user)
  }
  if(route==='/api/projects'||route==='/api/chat-threads'){
    if(!user)return error('sign_in',401)
    if(route==='/api/projects'&&request.method==='GET')return json({projects:await projectsFor(db,user)})
    if(request.method!=='POST')return error('method',405)
    if(request.headers.get('origin')!==origin)return error('origin',403)
    return createLayout(request,db,user,route==='/api/projects')
  }

  const projectPath=route.match(/^\/api\/projects\/([0-9a-f-]{36})$/)
  if(projectPath){
    if(!user)return error('sign_in',401)
    if(!uuid(projectPath[1]))return error('invalid',400)
    if(request.method!=='PATCH')return error('method',405)
    if(request.headers.get('origin')!==origin)return error('origin',403)
    let payload
    try{payload=await boundedJSON(request)}catch{return error('invalid',400)}
    const data=layoutFields(payload,['title','pinned','position'])
    if(!data)return error('invalid',400)
    const id=projectPath[1]
    const result=await db.prepare('UPDATE desk_projects SET '+Object.keys(data).map(key=>key+'=?').join(',')+' WHERE owner_id=? AND id=?').bind(...Object.values(data),user,id).run()
    if(!result.meta.changes)return error('not_found',404)
    return json({project:present(await db.prepare('SELECT '+projectFields+' FROM desk_projects WHERE owner_id=? AND id=?').bind(user,id).first())})
  }

  if (route === '/api/requests') {
    if (!user) return error('sign_in',401)
    if (request.method === 'GET') {
      const thread=url.searchParams.get('thread')
      if(thread!==null&&!idPattern.test(thread))return error('invalid',400)
      const {results:threads}=await env.DB.prepare(
        'SELECT root.id,root.title,root.project_id,root.pinned,root.position,MAX(message.updated_at) AS updated_at FROM web_requests root '+
        'JOIN web_requests message ON message.owner_id=root.owner_id AND COALESCE(message.thread_id,message.id)=root.id '+
        'WHERE root.owner_id=? AND COALESCE(root.thread_id,root.id)=root.id GROUP BY root.id,root.title ORDER BY root.pinned DESC,root.position IS NULL,root.position ASC,updated_at DESC,root.id DESC'
      ).bind(user).all()
      const root=thread?await db.prepare('SELECT thread_context FROM web_requests WHERE owner_id=? AND id=? AND COALESCE(thread_id,id)=id').bind(user,thread).first():null
      if(thread&&!root)return error('not_found',404)
      const results=thread?(await db.prepare('SELECT '+browserFields+' FROM web_requests WHERE owner_id=? AND COALESCE(thread_id,id)=? AND is_blank_thread=0 ORDER BY created_at DESC,id DESC LIMIT 35').bind(user,thread).all()).results:[]
      // Send only the latest owner's model/effort pair, never another chat's content.
      const lastSent=await db.prepare('SELECT requested_model,requested_effort FROM web_requests WHERE owner_id=? AND is_blank_thread=0 ORDER BY created_at DESC,id DESC LIMIT 1').bind(user).first()
      return json({threads:threads.map(present),projects:await projectsFor(db,user),requests:results,
        context:root?.thread_context??'',last_sent_preference:lastSent??null})
    }
    if (request.method !== 'POST') return error('method',405)
    if (request.headers.get('origin') !== origin) return error('origin',403)
    let payload
    try {payload=await boundedJSON(request)} catch {return error('invalid',400)}
    const id = payload.id, title=text(payload.title,100), body=text(payload.body,4000)
    if(typeof id!=='string'||!idPattern.test(id)||!title.length||title.length>100||!body.length||body.length>4000) return error('invalid',400)
    const model=payload.requested_model??null, effort=payload.requested_effort??null
    if(model===null ? effort!==null : (typeof model!=='string'||!Object.hasOwn(efforts,model)||!efforts[model].includes(effort)))return error('invalid_model_preference',400)
    const thread = payload.thread_id ?? id
    if(typeof thread!=='string'||!idPattern.test(thread))return error('invalid',400)
    const existing = await env.DB.prepare('SELECT '+browserFields+' FROM web_requests WHERE owner_id=? AND id=?').bind(user,id).first()
    if(existing){
      if (existing.body!==body||existing.thread_id!==thread||existing.requested_model!==model||existing.requested_effort!==effort) return error('conflict',409)
      return json({request:existing})
    }
    if(thread!==id){
      const root=await env.DB.prepare('SELECT id FROM web_requests WHERE owner_id=? AND id=? AND COALESCE(thread_id,id)=id').bind(user,thread).first()
      if(!root)return error('not_found',404)
    }
    const now = new Date().toISOString()
    const count = 'SELECT COUNT(*) FROM web_requests WHERE owner_id = ? AND status IN (\'queued\',\'running\')'
    await env.DB.prepare('INSERT OR IGNORE INTO web_requests (id, owner_id, title, body, created_at, updated_at, thread_id, requested_model, requested_effort) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ('+count+') < 30').bind(id,user,title,body,now,now,thread,model,effort,user).run()
    const row = await env.DB.prepare('SELECT '+browserFields+' FROM web_requests WHERE owner_id=? AND id=?').bind(user,id).first()
    return row && row.body===body && row.thread_id===thread && row.requested_model===model && row.requested_effort===effort ? json({request:row},201) : error('limit_or_conflict',409)
  }

  const chatPath=route.match(/^\/api\/chat-threads\/([0-9a-f-]{36})$/)
  if(chatPath){
    if(!user)return error('sign_in',401)
    const id=chatPath[1]
    if(!idPattern.test(id))return error('invalid',400)
    if(!['PATCH','DELETE'].includes(request.method))return error('method',405)
    if(request.headers.get('origin')!==origin)return error('origin',403)
    const root=await env.DB.prepare('SELECT id FROM web_requests WHERE owner_id=? AND id=? AND COALESCE(thread_id,id)=id').bind(user,id).first()
    if(!root)return error('not_found',404)
    if(request.method==='PATCH'){
      let message
      try{message=await boundedJSON(request)}catch{return error('invalid',400)}
      if(Object.hasOwn(message,'context')){
        if(Object.keys(message).length!==1||typeof message.context!=='string')return error('invalid',400)
        const context=message.context.trim()
        if(context.length>2600)return error('invalid',400)
        const result=await env.DB.prepare('UPDATE web_requests SET thread_context=? WHERE owner_id=? AND id=? AND COALESCE(thread_id,id)=id').bind(context||null,user,id).run()
        return result.meta.changes===1?json({id,context}):error('not_found',404)
      }
      if(['project_id','pinned','position'].some(key=>Object.hasOwn(message,key))){
        const data=layoutFields(message,['project_id','pinned','position'])
        if(!data)return error('invalid',400)
        const withProject=Object.hasOwn(data,'project_id')&&data.project_id!==null
        const result=await db.prepare(
          'UPDATE web_requests SET '+Object.keys(data).map(key=>key+'=?').join(',')+
          ' WHERE owner_id=? AND id=? AND COALESCE(thread_id,id)=id'+
          (withProject?' AND EXISTS (SELECT 1 FROM desk_projects WHERE owner_id=? AND id=?)':'')
        ).bind(...Object.values(data),user,id,...(withProject?[user,data.project_id]:[])).run()
        if(!result.meta.changes)return error('not_found',404)
        return json({thread:present(await db.prepare('SELECT '+threadFields+' FROM web_requests WHERE owner_id=? AND id=?').bind(user,id).first())})
      }
      const title=text(message.title,100)
      if(!title||title.length>100)return error('invalid',400)
      const result=await env.DB.prepare('UPDATE web_requests SET title=? WHERE owner_id=? AND id=? AND COALESCE(thread_id,id)=id').bind(title,user,id).run()
      return result.meta.changes===1?json({id,title}):error('not_found',404)
    }
    const result=await env.DB.prepare(
      "DELETE FROM web_requests WHERE owner_id=? AND COALESCE(thread_id,id)=? AND NOT EXISTS "+
      "(SELECT 1 FROM web_requests AS active WHERE active.owner_id=? AND COALESCE(active.thread_id,active.id)=? AND active.status='running')"
    ).bind(user,id,user,id).run()
    return result.meta.changes>0?json({removed:true}):error('running_or_missing',409)
  }

  // The host authenticates the runner before forwarding service requests.
  // Browser sessions have an identity and are always rejected here.
  if (route === '/api/dot-inbox') {
    if(user||request.headers.get('x-desk-service')!=='1'||request.headers.has('origin')) return error('forbidden',403)
    if (request.method==='GET') {
      const contextId=url.searchParams.get('context')
      if(contextId!==null){
        if(!idPattern.test(contextId))return error('invalid',400)
        const item=await env.DB.prepare('SELECT owner_id, created_at, status, COALESCE(thread_id,id) AS thread_id FROM web_requests WHERE id=?').bind(contextId).first()
        if(!item)return error('not_found',404)
        if(item.status!=='running')return error('not_claimed',409)
        const {results}=await env.DB.prepare(
          'SELECT id, substr(body,1,1200) AS body, status, substr(receipt,1,1200) AS receipt, created_at '+
          'FROM web_requests WHERE owner_id=? AND COALESCE(thread_id,id)=? AND is_blank_thread=0 AND (created_at < ? OR (created_at = ? AND id < ?)) '+
          'ORDER BY created_at DESC, id DESC LIMIT 6'
        ).bind(item.owner_id,item.thread_id,item.created_at,item.created_at,contextId).all()
        const root=await env.DB.prepare('SELECT thread_context FROM web_requests WHERE owner_id=? AND id=? AND COALESCE(thread_id,id)=id').bind(item.owner_id,item.thread_id).first()
        return json({previous:results.reverse(),thread_context:root?.thread_context??''})
      }
      const {results}=await env.DB.prepare("SELECT "+fields+" FROM web_requests WHERE status='queued' ORDER BY created_at, id LIMIT 2").all()
      return json({requests:results})
    }
    if(request.method!=='POST')return error('method',405)
    let payload
    try {payload=await boundedJSON(request)} catch {return error('invalid',400)}
    const id=payload.id, status=payload.status, receipt=text(payload.receipt,4800)
    if(typeof id!=='string'||!idPattern.test(id)||!states.includes(status)||receipt.length>4800||(!receipt&&status!=='running'))return error('invalid',400)
    const from=status==='running'?'queued':'running'
    const gate=status==='running' ? " AND NOT EXISTS (SELECT 1 FROM web_requests AS earlier WHERE earlier.owner_id=web_requests.owner_id AND COALESCE(earlier.thread_id,earlier.id)=COALESCE(web_requests.thread_id,web_requests.id) AND (earlier.created_at<web_requests.created_at OR (earlier.created_at=web_requests.created_at AND earlier.id<web_requests.id)) AND earlier.status IN ('queued','running'))" : ''
    const now=new Date().toISOString()
    const started=status==='running'?', started_at=?':''
    const result=await env.DB.prepare('UPDATE web_requests SET status=?, receipt=?, updated_at=?'+started+' WHERE id=? AND status=?'+gate).bind(status,receipt||null,now,...(started?[now]:[]),id,from).run()
    return result.meta.changes===1 ? json({updated:true}) : error('conflict',409)
  }
  return error('not_found',404)
}
