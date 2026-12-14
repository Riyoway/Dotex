import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { requests } from '../worker/requests.mjs'
const base='https://desk.example.test'
function database(){
  const db=new DatabaseSync(':memory:')
  db.exec(readFileSync('drizzle/0000_web_requests.sql','utf8'))
  db.exec(readFileSync('drizzle/0001_request_threads.sql','utf8'))
  db.exec(readFileSync('drizzle/0002_request_model.sql','utf8'))
  db.exec(readFileSync('drizzle/0003_request_effort.sql','utf8'))
  db.exec(readFileSync('drizzle/0004_thread_context.sql','utf8'))
  db.exec(readFileSync('drizzle/0005_projects_and_chat_layout.sql','utf8'))
  db.exec(readFileSync('drizzle/0006_live_work_log.sql','utf8'))
  return {DB:{batch(statements){
    db.exec('BEGIN')
    try{
      const results=statements.map(statement=>statement.run())
      db.exec('COMMIT')
      return results
    }catch(error){
      db.exec('ROLLBACK')
      throw error
    }
  },prepare(sql){
    const s=db.prepare(sql)
    return {all:()=>({results:s.all()}),bind(...args){return {all:()=>({results:s.all(...args)}),first:()=>s.get(...args),run:()=>({meta:{changes:Number(s.run(...args).changes)}})}}}
    }
  }}
}
function call(env,path,opts={}){
  const {user,body,origin,service,method}=opts
  const headers={...(user?{'oai-authenticated-user-id':user}:{}),...(service?{'x-desk-service':'1'}:{}),...(origin?{origin}:{}),...(body?{'content-type':'application/json'}:{})}
  return requests(new Request(base+path,{method:method??(body?'POST':'GET'),headers,body:body?JSON.stringify(body):undefined}),env)
}
const request={id:'12345678-9abc-4def-8567-123456789abc',title:'作業',body:'依頼内容'}
test('Requires signed-in visitor, exact origin, and validated content',async()=>{
  const db=database()
  assert.equal((await call(db,'/api/requests')).status,401)
  assert.equal((await call(db,'/api/requests',{user:'alice',origin:'https://elsewhere.test',body:request})).status,403)
  assert.equal((await call(db,'/api/requests',{user:'alice',origin:base,body:{...request,body:' '}})).status,400)
  assert.equal((await call(db,'/api/requests',{user:'alice',origin:base,body:{...request,body:'あ'.repeat(4001)}})).status,400)
})
test('Submit, isolate visitors, deduplicate retries, and claim/finish exactly once',async()=>{
  const db=database()
  const submit=await call(db,'/api/requests',{user:'alice',origin:base,body:request})
  assert.equal(submit.status,201);assert.equal((await submit.json()).request.status,'queued')
  assert.equal((await call(db,'/api/requests',{user:'alice',origin:base,body:request})).status,200)
  assert.equal((await call(db,'/api/requests',{user:'alice',origin:base,body:{...request,body:'changed'}})).status,409)
  assert.equal((await (await call(db,'/api/requests',{user:'bob'})).json()).threads.length,0)
  assert.equal((await call(db,'/api/dot-inbox',{user:'alice',service:true})).status,403)
  assert.equal((await (await call(db,'/api/dot-inbox',{service:true})).json()).requests.length,1)
  const claim={id:request.id,status:'running'}
  assert.equal((await call(db,'/api/dot-inbox',{service:true,body:claim})).status,200)
  assert.equal((await call(db,'/api/dot-inbox',{service:true,body:claim})).status,409)
  assert.equal((await call(db,'/api/dot-inbox',{service:true,body:{...claim,status:'done',receipt:'結果を確認しました'}})).status,200)
  assert.equal((await (await call(db,'/api/requests?thread='+request.id,{user:'alice'})).json()).requests[0].receipt,'結果を確認しました')
})

test('A claimed chat turn receives earlier turns of the same authenticated owner only',async()=>{
  const db=database()
  const other='a2345678-9abc-4def-8567-123456789abc'
  const next='b2345678-9abc-4def-8567-123456789abc'
  const unrelated='c2345678-9abc-4def-8567-123456789abc'
  await call(db,'/api/requests',{user:'alice',origin:base,body:request})
  await call(db,'/api/dot-inbox',{service:true,body:{id:request.id,status:'running'}})
  await call(db,'/api/dot-inbox',{service:true,body:{id:request.id,status:'done',receipt:'前の返信'}})
  await call(db,'/api/requests',{user:'bob',origin:base,body:{...request,id:other,body:'他の利用者の会話'}})
  await call(db,'/api/requests',{user:'alice',origin:base,body:{...request,id:unrelated,body:'同じ人の別件'}})
  assert.equal((await call(db,'/api/requests',{user:'bob',origin:base,body:{...request,id:next,thread_id:request.id,body:'別人のチャット'}})).status,404)
  await call(db,'/api/requests',{user:'alice',origin:base,body:{...request,id:next,thread_id:request.id,body:'その続き'}})
  const route='/api/dot-inbox?context='+next
  assert.equal((await call(db,route,{service:true})).status,409)
  await call(db,'/api/dot-inbox',{service:true,body:{id:next,status:'running'}})
  assert.equal((await call(db,route,{service:true,user:'alice'})).status,403)
  const previous=(await (await call(db,route,{service:true})).json()).previous
  assert.equal(previous.length,1)
  const listed=await (await call(db,'/api/requests',{user:'alice'})).json()
  assert.equal(listed.threads.length,2)
  assert.equal((await (await call(db,'/api/requests?thread='+request.id,{user:'alice'})).json()).requests.length,2)
  assert.equal(previous[0].body,request.body)
  assert.equal(previous[0].receipt,'前の返信')
})

test('Model and effort are validated, persisted as preferences, and kept separate from body',async()=>{
  const db=database()
  const submit=(values)=>call(db,'/api/requests',{user:'alice',origin:base,body:{...request,...values}})
  const desired={requested_model:'gpt-6.3-astra',requested_effort:'persistent'}
  assert.equal((await submit({...desired,requested_model:'gpt-6.2-sol'})).status,400)
  assert.equal((await submit({...desired,requested_model:'another-model'})).status,400)
  assert.equal((await submit({requested_effort:'high'})).status,400)
  const response=await submit(desired)
  assert.equal(response.status,201)
  const row=(await response.json()).request
  assert.equal(row.requested_model,desired.requested_model)
  assert.equal(row.requested_effort,desired.requested_effort)
  assert.equal(row.body,request.body)
  assert.equal((await submit({...desired,requested_effort:'max'})).status,409)
})

test('Only the owning visitor can rename or remove a thread; running work blocks deletion',async()=>{
  const db=database()
  await call(db,'/api/requests',{user:'alice',origin:base,body:request})
  const url='/api/chat-threads/'+request.id
  assert.equal((await call(db,url,{user:'bob',origin:base,method:'DELETE'})).status,404)
  assert.equal((await call(db,url,{user:'alice',origin:'https://elsewhere.test',method:'DELETE'})).status,403)
  assert.equal((await call(db,url,{user:'alice',origin:base,method:'PATCH',body:{title:' '}})).status,400)
  const changed=await call(db,url,{user:'alice',origin:base,method:'PATCH',body:{title:'新しい名前'}})
  assert.equal((await changed.json()).title,'新しい名前')
  await call(db,'/api/dot-inbox',{service:true,body:{id:request.id,status:'running'}})
  assert.equal((await call(db,url,{user:'alice',origin:base,method:'DELETE'})).status,409)
  await call(db,'/api/dot-inbox',{service:true,body:{id:request.id,status:'done',receipt:'完了'}})
  const follow='b2345678-9abc-4def-8567-123456789abc'
  await call(db,'/api/requests',{user:'alice',origin:base,body:{...request,id:follow,thread_id:request.id,body:'続き'}})
  assert.equal((await call(db,url,{user:'alice',origin:base,method:'DELETE'})).status,200)
  assert.equal((await (await call(db,'/api/requests',{user:'alice'})).json()).threads.length,0)
  assert.equal((await (await call(db,'/api/dot-inbox',{service:true})).json()).requests.length,0)
})

test('Context notes stay private and are returned only for the matching conversation',async()=>{
  const db=database()
  const alternate='d2345678-9abc-4def-8567-123456789abc'
  await call(db,'/api/requests',{user:'alice',origin:base,body:request})
  await call(db,'/api/requests',{user:'alice',origin:base,body:{...request,id:alternate}})
  const url='/api/chat-threads/'+request.id
  assert.equal((await call(db,url,{user:'bob',origin:base,method:'PATCH',body:{context:'no'}})).status,404)
  assert.equal((await call(db,url,{user:'alice',origin:base,method:'PATCH',body:{context:'この作業専用の前提'}})).status,200)
  const get=t=>call(db,'/api/requests?thread='+t,{user:'alice'})
  assert.equal((await (await get(alternate)).json()).context,'')
  assert.equal((await (await get(request.id)).json()).context,'この作業専用の前提')
  assert.equal((await call(db,'/api/dot-inbox',{service:true,body:{id:request.id,status:'running'}})).status,200)
  const data=await (await call(db,'/api/dot-inbox?context='+request.id,{service:true})).json()
  assert.equal(data.thread_context,'この作業専用の前提')
  assert.equal((await call(db,url,{user:'alice',origin:base,method:'PATCH',body:{context:''}})).status,200)
  assert.equal((await (await get(request.id)).json()).context,'')
})

const projectId='b0000000-0000-4000-8000-000000000000'
const alternateProject='c0000000-0000-4000-8000-000000000000'
const blankId='d0000000-0000-4000-8000-000000000000'
const nextId='e0000000-0000-4000-8000-000000000000'
const owner=(db,path,body,method)=>call(db,path,{user:'alice',origin:base,body,method})

test('Projects are private, can be renamed and pinned, and persist ordering',async()=>{
  const db=database()
  const payload={id:projectId,title:'Web app',position:12}
  assert.equal((await call(db,'/api/projects',{origin:base,body:payload})).status,401)
  assert.equal((await call(db,'/api/projects',{user:'alice',origin:'https://elsewhere.test',body:payload})).status,403)
  assert.equal((await owner(db,'/api/projects',{...payload,position:-1})).status,400)
  assert.equal((await owner(db,'/api/projects',payload)).status,201)
  assert.equal((await owner(db,'/api/projects',payload)).status,200)
  assert.equal((await owner(db,'/api/projects',{...payload,title:'other'})).status,409)
  assert.equal((await owner(db,'/api/projects',{id:alternateProject,title:'Research',position:1})).status,201)
  const route='/api/projects/'+projectId
  assert.equal((await call(db,route,{user:'bob',origin:base,method:'PATCH',body:{pinned:true}})).status,404)
  assert.equal((await call(db,route,{user:'alice',origin:'https://elsewhere.test',method:'PATCH',body:{pinned:true}})).status,403)
  assert.equal((await owner(db,route,{pinned:1},'PATCH')).status,400)
  assert.deepEqual((await (await owner(db,route,{pinned:true,title:'Renamed'},'PATCH')).json()).project,{id:projectId,title:'Renamed',pinned:true,position:12})
  assert.deepEqual((await (await owner(db,'/api/requests')).json()).projects.map(p=>p.id),[projectId,alternateProject])
  assert.deepEqual((await (await call(db,'/api/projects',{user:'bob'})).json()).projects,[])
  await owner(db,route,{pinned:false,position:null},'PATCH')
  assert.deepEqual((await (await owner(db,'/api/projects')).json()).projects.map(p=>p.id),[alternateProject,projectId])
})

test('Threads move across owner projects and unassigned without changing history or queue',async()=>{
  const db=database()
  await owner(db,'/api/requests',request)
  await owner(db,'/api/projects',{id:projectId,title:'Web app'})
  await call(db,'/api/projects',{user:'bob',origin:base,body:{id:alternateProject,title:'Private'}})
  const route='/api/chat-threads/'+request.id
  assert.equal((await owner(db,route,{project_id:alternateProject},'PATCH')).status,404)
  assert.equal((await call(db,route,{user:'bob',origin:base,method:'PATCH',body:{project_id:alternateProject}})).status,404)
  assert.equal((await owner(db,route,{context:'mixing',pinned:true},'PATCH')).status,400)
  await owner(db,route,{context:'Local context'},'PATCH')
  const moved=await owner(db,route,{project_id:projectId,pinned:true,position:24},'PATCH')
  assert.equal(moved.status,200)
  assert.deepEqual(((await moved.json()).thread),{
    id:request.id,title:request.title,updated_at:(await (await owner(db,'/api/requests')).json()).threads[0].updated_at,
    project_id:projectId,pinned:true,position:24
  })
  await owner(db,'/api/chat-threads',{id:blankId,title:'New chat',project_id:projectId,pinned:true,position:12})
  assert.deepEqual((await (await owner(db,'/api/requests')).json()).threads.map(t=>t.id),[blankId,request.id])
  assert.equal((await owner(db,route,{project_id:null,position:null,pinned:false},'PATCH')).status,200)
  const data=(await (await owner(db,'/api/requests?thread='+request.id)).json())
  assert.equal(data.context,'Local context')
  assert.deepEqual(data.requests.map(r=>r.body),[request.body])
  assert.deepEqual(data.threads.find(t=>t.id===request.id).project_id,null)
  assert.deepEqual((await (await call(db,'/api/dot-inbox',{service:true})).json()).requests.map(t=>t.id),[request.id])
})

test('Blank chats persist through reload without a fake request in history or service context',async()=>{
  const db=database()
  const payload={id:blankId,title:'New chat',project_id:null,pinned:false,position:null}
  assert.equal((await call(db,'/api/chat-threads',{user:'alice',origin:'https://elsewhere.test',body:payload})).status,403)
  assert.equal((await owner(db,'/api/chat-threads',{...payload,project_id:projectId})).status,404)
  const created=await owner(db,'/api/chat-threads',payload)
  assert.equal(created.status,201)
  assert.equal((await created.json()).thread.id,blankId)
  assert.equal((await owner(db,'/api/chat-threads',payload)).status,200)
  const route='/api/requests?thread='+blankId
  assert.deepEqual((await (await owner(db,route)).json()).requests,[])
  assert.equal((await call(db,route,{user:'bob'})).status,404)
  assert.deepEqual((await (await call(db,'/api/dot-inbox',{service:true})).json()).requests,[])
  await owner(db,'/api/chat-threads/'+blankId,{context:'Before first turn'},'PATCH')
  const first={...request,id:nextId,thread_id:blankId}
  assert.equal((await owner(db,'/api/requests',first)).status,201)
  assert.equal((await owner(db,'/api/requests',first)).status,200)
  assert.equal((await call(db,'/api/dot-inbox',{service:true,body:{id:nextId,status:'running'}})).status,200)
  const context=(await (await call(db,'/api/dot-inbox?context='+nextId,{service:true})).json())
  assert.deepEqual(context,{previous:[],thread_context:'Before first turn'})
  const history=(await (await owner(db,route)).json())
  assert.deepEqual(history.requests.map(r=>r.id),[nextId])
  assert.equal(history.threads[0].id,blankId)
})

test('Organizer reorder moves and ranks mixed items in one mutation and refuses foreign targets',async()=>{
  const db=database()
  await owner(db,'/api/projects',{id:projectId,title:'Mine',position:40})
  await call(db,'/api/projects',{user:'bob',origin:base,body:{id:alternateProject,title:'Private'}})
  await owner(db,'/api/requests',request)
  const items=[
    {kind:'project',id:projectId,position:12,pinned:true},
    {kind:'thread',id:request.id,position:3.5,project_id:projectId,pinned:true}
  ]
  assert.equal((await owner(db,'/api/organizer',{items:[...items,{kind:'project',id:alternateProject,position:1}]},'PATCH')).status,404)
  const read=async()=>(await (await owner(db,'/api/requests')).json())
  const before=await read()
  assert.equal(before.projects[0].position,40)
  assert.equal(before.threads[0].project_id,null)
  assert.equal((await owner(db,'/api/organizer',{items},'PATCH')).status,200)
  const data=await read()
  assert.deepEqual(data.projects[0],{id:projectId,title:'Mine',position:12,pinned:true})
  assert.equal(data.threads[0].project_id,projectId)
  assert.equal(data.threads[0].position,3.5)
  assert.equal(data.threads[0].pinned,true)
  assert.equal((await owner(db,'/api/organizer',{items:[{kind:'thread',id:request.id,position:null,project_id:null}]},'PATCH')).status,200)
  const reset=(await read()).threads[0]
  assert.equal(reset.position,null)
  assert.equal(reset.project_id,null)
  assert.equal(reset.pinned,true)
})

test('Browser rows expose only observed work start; completion/repeated claims do not rewrite it',async()=>{
  const db=database()
  const submitted=await owner(db,'/api/requests',request)
  assert.equal((await submitted.json()).request.started_at,null)
  const read=async()=>(await (await owner(db,'/api/requests?thread='+request.id)).json()).requests[0]
  const claim=()=>call(db,'/api/dot-inbox',{service:true,body:{id:request.id,status:'running'}})
  assert.equal((await claim()).status,200)
  const start=(await read()).started_at
  assert.ok(Number.isFinite(Date.parse(start)))
  assert.equal((await claim()).status,409)
  await call(db,'/api/dot-inbox',{service:true,body:{id:request.id,status:'done',receipt:'Complete'}})
  assert.equal((await read()).started_at,start)
})

test('Work log accepts only private service writes; older snapshots cannot undo progress',async()=>{
  const db=database(), time='2026-12-13T18:15:00.000Z'
  const row={id:'avatar',title:'Avatar',area:'3D',status:'active',updated:'2026-12-14',updated_at:time,summary:'Modeling',milestones:[{date:'2026-12-14',text:'Began'}]}
  const write=(body,extra={})=>call(db,'/api/dot-work-log',{service:true,body,...extra})
  assert.equal((await write(row,{user:'alice'})).status,403)
  assert.equal((await write(row,{origin:base})).status,403)
  assert.equal((await write(row,{service:false})).status,403)
  assert.equal((await write({...row,links:[{label:'Bad',url:'javascript:alert(1)'}]})).status,400)
  assert.equal((await (await write(row)).json()).updated,true)
  assert.equal((await (await write({...row,status:'done',updated_at:'2026-12-13T18:16:00.000Z'})).json()).updated,true)
  assert.equal((await (await write(row)).json()).updated,false)
  assert.equal((await call(db,'/api/work-log')).status,401)
  assert.equal((await call(db,'/api/work-log',{user:'alice',method:'POST',body:row})).status,405)
  const result=await (await call(db,'/api/work-log',{user:'alice'})).json()
  assert.equal(result.entries.length,1)
  assert.equal(result.entries[0].status,'done')
})

test('New chats can bootstrap from the owner’s last sent model without reading other chats',async()=>{
  const db=database()
  const get=async(user,path='/api/requests')=>await (await call(db,path,{user})).json()
  const send=async(user,data)=>(await call(db,'/api/requests',{user,origin:base,body:data})).status
  const astra={requested_model:'gpt-6.3-astra',requested_effort:'persistent'}
  const sol={requested_model:'gpt-6.2-sol',requested_effort:'high'}
  assert.equal((await get('alice')).last_sent_preference,null)
  assert.equal(await send('alice',{...request,...astra}),201)
  assert.equal(await send('bob',{...request,...sol,id:'a2345678-9abc-4def-8567-123456789abc'}),201)
  const empty=await get('alice')
  assert.deepEqual(empty.requests,[])
  assert.deepEqual(empty.last_sent_preference,astra)
  assert.deepEqual((await get('bob')).last_sent_preference,sol)
  assert.equal((await get('carol')).last_sent_preference,null)
  const id='f2345678-9abc-4def-8567-123456789abc'
  await new Promise(resolve=>setTimeout(resolve,4))
  assert.equal(await send('alice',{...request,id}),201)
  const existing=await get('alice','/api/requests?thread='+request.id)
  assert.deepEqual(existing.last_sent_preference,{requested_model:null,requested_effort:null})
  assert.equal(existing.requests[0].requested_effort,'persistent')
})
