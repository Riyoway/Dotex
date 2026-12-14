import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowUp, Check, ChevronDown, ChevronRight, CircleAlert, Inbox, NotebookPen, RotateCcw, RotateCw, Zap } from 'lucide-react'
import { Popover } from 'radix-ui'
import { Organizer } from './Organizer'
import { updateRows, type Project, type Thread, type DirectoryChange } from './organization'
import { EffortSlider } from './EffortSlider'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import './request-box.css'
import { Transcript } from './Transcript'

import { automatic, composerPreference, effortLabels, models, parsePreference, preferenceKey, readPreference,
  type Effort, type Model, type Preference } from './model-preference'

const levels=Object.keys(effortLabels) as Effort[]
const labels={queued:'Sent · Waiting for Dot',running:'In progress',waiting:'Needs review',done:'Done',failed:'Failed'} as const
type Entry=Preference & {id:string;title:string;body:string;status:keyof typeof labels;receipt:string|null;created_at:string;updated_at:string;started_at?:string|null;thread_id:string}
type Attempt=Preference & {id:string;title:string;body:string;thread_id?:string}
type Connection='loading'|'ready'|'login'|'unavailable'
type InboxState={ lastSentPreference:Preference|null; projects:Project[]; onChange:(change:DirectoryChange)=>void; rows:Entry[]; threads:Thread[]; thread:string|null; connection:Connection; refreshing:boolean; busy:boolean; refresh:()=>Promise<void>; send:(body:string,preference:Preference)=>Promise<boolean>; sendError:string; rename:(id:string,title:string)=>Promise<void>; remove:(id:string)=>Promise<void>; context:string; saveContext:(id:string,value:string)=>Promise<void> }
const InboxContext=createContext<InboxState|null>(null)
const requestURL='/api/requests'
const chatRoute=(id:string) => '#requests/'+id
const activeThread=()=>location.hash.match(/^#requests\/([0-9a-f-]{36})$/)?.[1]??null
async function responseData(response:Response){
  if(response.status===401)throw new Error('sign_in')
  if(!response.ok)throw new Error(response.status===409?'conflict':'network')
  if(!(response.headers.get('content-type')??'').includes('application/json'))throw new Error('network')
  return response.json()
}
function useInbox(){const value=useContext(InboxContext);if(!value)throw Error('Missing request provider');return value}

export function RequestsProvider({children}:{children:ReactNode}) {
  const [connection,setConnection]=useState<Connection>('loading')
  const [threads,setThreads]=useState<Thread[]>([])
  const [projects,setProjects]=useState<Project[]>([])
  const [thread,setThread]=useState(activeThread)
  const [snapshot,setSnapshot]=useState<{thread:string|null;rows:Entry[];context:string}>({thread:null,rows:[],context:''})
  const [lastSentPreference,setLastSentPreference]=useState<Preference|null>(null)
  const [busy,setBusy]=useState(false)
  const [refreshing,setRefreshing]=useState(false)
  const [sendError,setSendError]=useState('')
  const attempt=useRef<Attempt|null>(null)
  const operation=useRef({sending:false,revision:0})
  async function refresh(){
    const revision=++operation.current.revision
    const selected=activeThread()
    setRefreshing(true)
    try{
      const url=selected?requestURL+'?thread='+encodeURIComponent(selected):requestURL
      const data=await responseData(await fetch(url,{cache:'no-store',credentials:'same-origin'}))
      if(!Array.isArray(data.requests)||!Array.isArray(data.threads))throw new Error('network')
      if(revision===operation.current.revision){
        setProjects(data.projects ?? [])
        setLastSentPreference(parsePreference(data.last_sent_preference))
        setThreads(data.threads);setSnapshot({thread:selected,rows:data.requests,context:typeof data.context==='string'?data.context:''});setConnection('ready')
      }
    }catch(e){
      if(revision===operation.current.revision)setConnection(e instanceof Error&&e.message==='sign_in'?'login':'unavailable')
    }finally{if(revision===operation.current.revision)setRefreshing(false)}
  }
  useEffect(()=>{
    const navigate=()=>{setThread(activeThread());void refresh()}
    const visible=()=>{if(document.visibilityState==='visible'&&!operation.current.sending)void refresh()}
    void refresh()
    window.addEventListener('hashchange',navigate)
    document.addEventListener('visibilitychange',visible)
    const interval=window.setInterval(visible,30_000)
    return ()=>{window.removeEventListener('hashchange',navigate);document.removeEventListener('visibilitychange',visible);window.clearInterval(interval)}
  },[])
  // Poll the visible chat more often only while awaiting an actual claim.
  // This does not change the schedule that processes incoming messages.
  const waitingForDot=snapshot.thread===thread&&snapshot.rows.some(row=>row.status==='queued')
  useEffect(()=>{
    if(!waitingForDot||!thread)return
    const interval=window.setInterval(()=>{
      if(document.visibilityState==='visible'&&activeThread()===thread&&!operation.current.sending)void refresh()
    },5000)
    return ()=>window.clearInterval(interval)
  },[waitingForDot,thread])
  async function send(text:string,preference:Preference){
    const body=text.trim()
    if (location.hash === '#work' || location.hash.startsWith('#work/')) return false
    if (connection!=='ready'||operation.current.sending||!body||body.length>4000)return false
    operation.current.sending=true
    setBusy(true);setSendError('')
    try{
      const oldThread=activeThread()??undefined
      if(!attempt.current||attempt.current.body!==body||attempt.current.thread_id!==oldThread||attempt.current.requested_model!==preference.requested_model||attempt.current.requested_effort!==preference.requested_effort){
        const lead=body.split(/\n/).find(line=>line.trim())?.trim()??'Web request'
        const title=lead.length<=100 ? lead : lead.slice(0,98).trimEnd()+'…'
        attempt.current={id:crypto.randomUUID(),title,body,thread_id:oldThread,...preference}
      }
      const data=await responseData(await fetch(requestURL,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(attempt.current)}))
      if(!data.request?.id)throw Error('network')
      const row=data.request as Entry
      setLastSentPreference(parsePreference(row))
      operation.current.revision++
      setSnapshot(before=>({thread:row.thread_id,context:before.thread===row.thread_id?before.context:'',rows:[row,...(before.thread===row.thread_id?before.rows.filter(x=>x.id!==row.id):[])].slice(0,35)}))
      if(!oldThread)setThreads(before=>[{id:row.thread_id,title:row.title,updated_at:row.updated_at,pinned:false,position:null,project_id:null},...before.filter(x=>x.id!==row.thread_id)])
      attempt.current=null
      setThread(row.thread_id)
      if(window.location.hash!==chatRoute(row.thread_id))window.location.hash=chatRoute(row.thread_id)
      else void refresh()
      return true
    }catch(e){
      if(e instanceof Error&&e.message==='sign_in')setConnection('login')
      setSendError(e instanceof Error&&e.message==='conflict'?'The queue may be full or this message may already be queued. Refresh the chat to check.':'Couldn’t confirm delivery. You can retry the same message without sending it twice.')
      return false
    }finally{operation.current.sending=false;setBusy(false)}
  }
  async function rename(id:string,title:string){
    const result=await fetch('/api/chat-threads/'+encodeURIComponent(id),{method:'PATCH',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({title})})
    if(!result.ok)throw Error(result.status===404?'Chat not found.':'Couldn’t rename this chat. Try again.')
    const data=await responseData(result)
    if(data.id!==id||typeof data.title!=='string')throw Error('Couldn’t confirm the new name.')
    setThreads(before=>before.map(t=>t.id===id?{...t,title:data.title}:t))
    void refresh()
  }
  async function remove(id:string){
    const result=await fetch('/api/chat-threads/'+encodeURIComponent(id),{method:'DELETE',credentials:'same-origin'})
    if(!result.ok)throw Error(result.status===409?'A request is in progress. Wait for the reply before deleting this chat.':'Couldn’t delete this chat.')
    const data=await responseData(result)
    if(!data.removed)throw Error('Couldn’t confirm deletion.')
    setThreads(before=>before.filter(t=>t.id!==id))
    if(activeThread()===id){
      setThread(null);setSnapshot({thread:null,rows:[],context:''})
      window.location.hash='requests'
    }else void refresh()
  }
  async function saveContext(id:string,value:string){
    const result=await fetch('/api/chat-threads/'+encodeURIComponent(id),{method:'PATCH',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({context:value})})
    const data=await responseData(result)
    if(data.id!==id||typeof data.context!=='string')throw Error('Couldn’t confirm the save.')
    setSnapshot(before=>before.thread===id?{...before,context:data.context}:before)
    void refresh()
  }
  function onChange(change: DirectoryChange) {
    // Apply only server-confirmed edits and invalidate any older refresh.
    operation.current.revision++
    if ('thread' in change) {
      const added = change.thread
      setThreads(before => [added,...before.filter(t => t.id !== added.id)])
      setThread(added.id)
      setSnapshot({thread:added.id,rows:[],context:''})
      window.location.hash = chatRoute(added.id)
      return
    }
    if ('project' in change) {
      const project = change.project
      setProjects(before => before.some(p => p.id === project.id)
        ? before.map(p => p.id === project.id ? project : p) : [project,...before])
    } else {
      setProjects(before => updateRows(before,'project',change.patches))
      setThreads(before => updateRows(before,'thread',change.patches))
    }
    void refresh()
  }
  return <InboxContext.Provider value={{projects,onChange,lastSentPreference,rows:snapshot.thread===thread?snapshot.rows:[],context:snapshot.thread===thread?snapshot.context:'',threads,thread,connection,refreshing,busy,refresh,send,sendError,rename,remove,saveContext}}>{children}</InboxContext.Provider>
}
export function ChatLinks(){
  const {threads,projects,thread,connection,busy,rename,remove,onChange}=useInbox()
  return <Organizer threads={threads} projects={projects} selected={thread}
    ready={connection==='ready' && !busy} rename={rename} remove={remove} onChange={onChange}/>
}
export function ChatHeading(){
  const {threads,thread}=useInbox()
  const title=threads.find(x=>x.id===thread)?.title??(thread?'Chat':'New chat')
  return <><span className="request-heading-category">Chat</span><span className="request-heading-title" title={title}>{title}</span></>
}
function ContextEditor({id,initial,save}:{id:string;initial:string;save:(id:string,value:string)=>Promise<void>}){
  const [open,setOpen]=useState(false)
  const [value,setValue]=useState('')
  const [error,setError]=useState('')
  const [saving,setSaving]=useState(false)
  const submitting=useRef(false)
  async function submit(event:FormEvent){
    event.preventDefault()
    if(submitting.current||value.trim()===initial)return
    submitting.current=true;setSaving(true);setError('')
    try{await save(id,value.trim());setOpen(false)}
    catch{setError('Couldn’t save the context for this chat.')}
    finally{submitting.current=false;setSaving(false)}
  }
  return <Dialog open={open} onOpenChange={next=>{
    if(submitting.current)return
    if(next){setValue(initial);setError('')}
    setOpen(next)
  }}>
    <DialogTrigger asChild><Button size="icon-sm" variant="ghost" aria-label="Chat context" title="Chat context"><NotebookPen aria-hidden/></Button></DialogTrigger>
    <DialogContent className="request-context-dialog">
      <DialogHeader><DialogTitle>Chat context</DialogTitle>
      <DialogDescription>Add goals, repositories or instructions. The runner receives these only for this chat.</DialogDescription></DialogHeader>
      <form onSubmit={submit}><Textarea aria-label="Context" value={value} onChange={e=>setValue(e.target.value)} maxLength={2600} rows={6}
        placeholder="Example: Focus on the web app. Check the current behavior before editing code."/>
      {error&&<p role="alert">{error}</p>}
      <div><Button type="button" variant="ghost" disabled={saving} onClick={()=>setOpen(false)}>Cancel</Button>
        <Button type="submit" disabled={saving||value.trim()===initial}>{saving?'Saving…':'Save'}</Button></div>
      </form>
    </DialogContent>
  </Dialog>
}
export function ChatRefresh(){
  const {refreshing,refresh,thread,context,connection,saveContext}=useInbox()
  return <>{thread&&connection==='ready'&&<ContextEditor key={thread} id={thread} initial={context} save={saveContext}/>}
    <Button size="icon-sm" variant="ghost" aria-label="Refresh chat history" disabled={refreshing} onClick={()=>void refresh()}><RotateCw aria-hidden/></Button></>
}
export function RequestsPane(){
  const {rows,connection}=useInbox()
  const chronological=[...rows].reverse()
  return <section className="request-thread" aria-label="Chat history">
    {connection!=='ready'&&<p className="request-connection" role="status">
      {connection==='loading'?'Loading chat history…':connection==='login'?'Open your local Dotex instance to send messages.':'Couldn’t load this chat. Refresh in a moment.'}
    </p>}
    {!rows.length&&connection==='ready'?<div className="request-empty"><Inbox aria-hidden/><strong>Start a new chat</strong><p>Each chat keeps its own context.</p></div>:null}
    <Transcript turns={chronological.map(row=>({...row,statusText:labels[row.status]??'Queued',
      preference:row.requested_model&&row.requested_effort?`${models[row.requested_model]} / ${effortLabels[row.requested_effort]}`:undefined
    }))}/>
  </section>
}
function ModelPicker({pref, change}:{pref:Preference;change:(v:Preference)=>void}){
  const [list,setList]=useState<boolean|null>(null)
  const [fastPreview,setFastPreview]=useState(false)
  const modelButton=useRef<HTMLButtonElement>(null)
  const showModels=list??!pref.requested_model
  const available=levels.filter(level=>level!=='persistent'||pref.requested_model==='gpt-6.3-astra')
  const current=pref.requested_effort??'medium'
  const index=Math.max(0,available.indexOf(current))
  const name=pref.requested_model?models[pref.requested_model]:'Default'
  function select(id:Model|null){
    if(!id){change(automatic);setList(true);setFastPreview(false);return}
    const previous=pref.requested_effort
    change({requested_model:id,requested_effort:previous&&!(id==='gpt-6.2-sol'&&previous==='persistent')?previous:'medium'})
    setList(false)
  }
  return <Popover.Root onOpenChange={open=>{if(!open)setList(null)}}>
    <Popover.Trigger asChild><button className="request-model-pill" type="button" aria-label="Choose model and effort">
      <span>{name}</span>{pref.requested_model&&<span>{effortLabels[current]}</span>}<ChevronDown aria-hidden/>
    </button></Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="request-model-popover" side="top" align="end" sideOffset={7} aria-label="Model and effort"
        collisionPadding={10} onOpenAutoFocus={event=>event.preventDefault()}>
        <div className="request-model-current" data-premium={current==='ultra'||current==='persistent'}>
          {pref.requested_model&&<button type="button" className="request-preview-speed" aria-pressed={fastPreview} aria-label="Speed up the animation only" title="Speed up the animation only" onClick={()=>setFastPreview(v=>!v)}><Zap aria-hidden/></button>}
          <span className="request-effort-current" aria-live="polite" aria-atomic="true"><span key={pref.requested_model?current:'auto'}>{pref.requested_model?effortLabels[current]:'Auto'}</span></span>
          <button type="button" className="request-reset-model" title="Reset to default" aria-label="Reset to default" onClick={()=>select(null)}><RotateCcw aria-hidden/></button>
          <button ref={modelButton} type="button" className="request-open-models" aria-expanded={showModels} onClick={()=>setList(!showModels)}><span>{name}</span><ChevronRight aria-hidden/></button>
        </div>
        <div className="request-model-disclosure" data-open={showModels} inert={!showModels}><div className="request-model-clip"><div className="request-model-choices" role="group" aria-label="Choose a model">
          <button type="button" aria-pressed={!pref.requested_model} onClick={()=>select(null)}>Default{!pref.requested_model&&<Check aria-hidden/>}</button>
          {Object.entries(models).map(([id, label])=><button type="button" aria-pressed={pref.requested_model===id} key={id} onClick={()=>{modelButton.current?.focus();select(id as Model)}}>{label}{pref.requested_model===id&&<Check aria-hidden/>}</button>)}
        </div></div></div>
        {pref.requested_model&&<EffortSlider fast={fastPreview} options={available.map(level=>effortLabels[level])} value={index}
          onChange={v=>change({...pref,requested_effort:available[v]??'medium'})}/>}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>
}

export function RequestComposer({active}:{active:boolean}){
  const {rows,connection,thread,busy,send,sendError,lastSentPreference}=useInbox()
  const [drafts,setDrafts]=useState<Record<string,string>>({})
  const [prefs,setPrefs]=useState<Record<string,Preference>>({})
  const [lastChoice,setLastChoice]=useState<Preference|null>(() => {
    try { return readPreference(window.localStorage) } catch { return null }
  })
  const key=thread??'new'
  const draft=drafts[key]??''
  const pref=composerPreference(prefs[key],rows[0],lastChoice,lastSentPreference)
  function setPreference(preference:Preference){
    setPrefs(previous=>({...previous,[key]:preference}))
    setLastChoice(preference)
    try { window.localStorage.setItem(preferenceKey,JSON.stringify(preference)) } catch { /* use the current session */ }
  }
  function setDraft(value:string){setDrafts(before=>({...before,[key]:value}))}
  const [notice,setNotice]=useState('')
  const box=useRef<HTMLTextAreaElement>(null)
  const canSend=active&&connection==='ready'&&!busy&&!!draft.trim()
  useEffect(()=>{const node=box.current;if(node){node.style.height='auto';node.style.height=Math.max(32,Math.min(node.scrollHeight,118))+'px'}},[draft,active])
  async function submit(event?:FormEvent){
    event?.preventDefault()
    if(!canSend)return
    setNotice('')
    const submitted=draft
    if(await send(submitted,pref)){setDrafts(before=>before[key]===submitted?{...before,[key]:''}:before);setNotice('Message sent.')}
  }
  if (!active) return null
  return <section className="request-composer" aria-label="Message composer">
    <form onSubmit={submit}>
      <textarea ref={box} value={draft} maxLength={4000} rows={1} aria-label="Message" placeholder={thread?'Reply in this chat…':'Message Dot…'}
        onChange={e=>{setDraft(e.target.value);setNotice('')}}
        onKeyDown={e=>{
          if(e.key!=='Enter'||e.shiftKey||e.nativeEvent.isComposing||e.keyCode===229)return
          if(!e.ctrlKey&&!e.metaKey&&!matchMedia('(pointer:fine)').matches)return
          if(!canSend)return
          e.preventDefault();void submit()
        }}/>
      <div className="request-composer-tools">
        <span className="request-keyguide">Shift + Enter for a new line</span>
        <div>
          <ModelPicker key={key} pref={pref} change={setPreference}/>
          <Button type="submit" size="icon-sm" className="request-send" aria-label={busy?'Sending':'Send message'} title="Send message" disabled={!canSend}><ArrowUp aria-hidden/></Button>
        </div>
      </div>
    </form>
    <div className="request-composer-foot"><span>Replies arrive when your connected runner processes the queue.</span></div>
    {pref.requested_model&&<p className="request-pref-note">Your selection carries over to new chats. The runner should ask before using another model or effort.</p>}
    {notice&&<p className="request-notice" role="status">{notice}</p>}
    {sendError&&<p className="request-send-error" role="alert"><CircleAlert aria-hidden/>{sendError}</p>}
  </section>
}
