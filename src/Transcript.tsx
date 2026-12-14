import { useEffect, useRef, useState } from 'react'
import { Check, Clipboard } from 'lucide-react'
import { blocks, inline, receivedAt } from './transcript-format'
import './transcript.css'

export type Turn = {id:string;body:string;receipt:string|null;created_at:string;updated_at:string;started_at?:string|null;statusText:string;status:string;preference?:string}
const tz='Asia/Tokyo'
const dateKey=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'})
const clock=new Intl.DateTimeFormat('en-US',{timeZone:tz,hour:'numeric',minute:'2-digit'})
const calendar=new Intl.DateTimeFormat('en-US',{timeZone:tz,weekday:'short',month:'short',day:'numeric'})
function stamp(value:string, showDay=false){
  const d=new Date(value)
  if(Number.isNaN(d.getTime()))return ''
  if(!showDay)return clock.format(d)
  const today=Date.now()
  const yesterday=today-86_400_000
  const day=dateKey.format(d)
  return (day===dateKey.format(today)?'Today':day===dateKey.format(yesterday)?'Yesterday':calendar.format(d))+' '+clock.format(d)
}
function workTime(turn:Turn){
  if(!turn.started_at)return null
  const elapsed=Math.floor((Date.parse(turn.updated_at)-Date.parse(turn.started_at))/1000)
  if(!Number.isFinite(elapsed)||elapsed<0)return null
  if(elapsed<1)return 'less than a second'
  if(elapsed<60)return elapsed+'s'
  const mins=Math.floor(elapsed/60), secs=elapsed%60
  return mins<60?mins+'m'+(secs?' '+secs+'s':''):Math.floor(mins/60)+'h '+mins%60+'m'
}
function Inline({value}:{value:string}){
  return inline(value).map((t,k)=>t.kind==='code'?<code key={k}>{t.text}</code>:t.kind==='strong'?<strong key={k}>{t.text}</strong>:t.kind==='em'?<em key={k}>{t.text}</em>:t.kind==='link'?<a key={k} href={t.href} target="_blank" rel="noopener noreferrer">{t.text}</a>:<span key={k}>{t.text}</span>)
}
function CopyText({value,label='Copy response'}:{value:string;label?:string}){
  const [state,setState]=useState<'ready'|'copied'|'failed'>('ready')
  const timer=useRef<number>(0)
  useEffect(()=>()=>window.clearTimeout(timer.current),[])
  async function copy(){
    try{await navigator.clipboard.writeText(value);setState('copied')}
    catch{setState('failed')}
    window.clearTimeout(timer.current);timer.current=window.setTimeout(()=>setState('ready'),1900)
  }
  return <><button type="button" className="transcript-copy" aria-label={state==='copied'?'Copied':label} title={state==='failed'?'Couldn’t copy':state==='copied'?'Copied':label} onClick={()=>void copy()}>
    {state==='copied'?<Check aria-hidden/>:<Clipboard aria-hidden/>}</button>
    <span role="status" className="sr-only">{state==='copied'?'Copied':state==='failed'?'Couldn’t copy':''}</span></>
}
export function ReplyText({value}:{value:string}){
  return <div className="transcript-rich">{blocks(value).map((b,i)=>{
    if(b.kind==='fence'){
      const code=b.lines.join('\n')
      return <div className="transcript-code" key={i}><div><span>{b.language||'Code'}</span><CopyText value={code} label="Copy code"/></div><pre><code>{code}</code></pre></div>
    }
    if(b.kind==='bullet'||b.kind==='ordered'){
      const Tag=b.kind==='ordered'?'ol':'ul'
      return <Tag key={i} start={b.kind==='ordered'?b.start:undefined}>{b.lines.map((line,n)=><li key={n}><Inline value={line}/></li>)}</Tag>
    }
    const Tag=b.kind==='heading'?'h2':b.kind==='quote'?'blockquote':'p'
    return <Tag key={i}><Inline value={b.lines.join('\n')}/></Tag>
  })}</div>
}
export function Transcript({turns}:{turns:Turn[]}){
  return <ol className="transcript">
    {turns.map((turn,i)=>{
      const divider=i===0||Date.parse(turn.created_at)-Date.parse(turns[i-1].created_at)>3_600_000
      const elapsed=turn.receipt?workTime(turn):null
      const accepted=receivedAt(turn)
      const showStatus=turn.status!=='done'
      return <li className="transcript-turn" key={turn.id}>
        {divider&&<time className="transcript-date" dateTime={turn.created_at}>{stamp(turn.created_at,true)}</time>}
        <div className="transcript-user" aria-label="Your message">
          <div className="transcript-bubble">{turn.body}</div>
          {!turn.receipt&&showStatus&&<div className="transcript-meta" role="status">{turn.statusText}</div>}
        </div>
        {accepted&&<div className="transcript-accepted" role="status">
          <Check aria-hidden/><span lang="ja">依頼を受け付けました。</span>
          <time dateTime={accepted} title={stamp(accepted,true)}>{stamp(accepted)}</time>
        </div>}
        {turn.receipt&&<article className="transcript-reply" aria-label="Dot response">
          {(elapsed||showStatus)&&<div className="transcript-meta">{elapsed?'Worked for '+elapsed:turn.statusText}{elapsed&&showStatus?' · '+turn.statusText:''}</div>}
          <ReplyText value={turn.receipt}/>
          <div className="transcript-actions"><CopyText value={turn.receipt}/>
            {!!turn.updated_at&&<time dateTime={turn.updated_at}>{stamp(turn.updated_at,true)}</time>}
            {turn.preference&&<span>Requested: {turn.preference}</span>}
          </div>
        </article>}
      </li>
    })}
  </ol>
}
