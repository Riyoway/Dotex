// Lightweight Markdown for short Dot replies. Never interpret raw HTML.
type Token={kind:'text'|'code'|'strong'|'em'|'link';text:string;href?:string}
export type Block={kind:'paragraph'|'fence'|'heading'|'bullet'|'ordered'|'quote';lines:string[];language?:string;start?:number}
export function safeLink(value:string) {
  try {
    const url=new URL(value)
    return (url.protocol==='http:'||url.protocol==='https:')&&!url.username&&!url.password?url.href:undefined
  } catch {return undefined}
}
export function inline(text:string):Token[]{
  const pattern=/`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\[([^\]\n]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()\[\]`]+)/g
  const result:Token[]=[]
  let start=0
  for(const m of text.matchAll(pattern)){
    if(m.index>start)result.push({kind:'text',text:text.slice(start,m.index)})
    if(m[1])result.push({kind:'code',text:m[1]})
    else if(m[2])result.push({kind:'strong',text:m[2]})
    else if(m[3])result.push({kind:'em',text:m[3]})
    else {
      const display=m[4]??m[6].replace(/[.,!?;:。、！？]+$/u,'')
      const href=safeLink(m[5]??display)
      if(href){
        result.push({kind:'link',text:display,href})
        if(!m[4]&&display.length<m[6].length)result.push({kind:'text',text:m[6].slice(display.length)})
      }else result.push({kind:'text',text:m[0]})
    }
    start=m.index+m[0].length
  }
  if(start<text.length)result.push({kind:'text',text:text.slice(start)})
  return result
}
const fence=/^\s*```([\w+.-]*)\s*$/
const heading=/^#{1,4}\s+(.+)/
const bullet=/^\s*[-+*]\s+(.+)/
const ordered=/^\s*(\d{1,4})[.)]\s+(.+)/
const quote=/^\s*>\s?(.+)/
export function blocks(text:string):Block[]{
  const lines=text.replace(/\r\n?/g,'\n').split('\n')
  const result:Block[]=[]
  for(let i=0;i<lines.length;){
    const line=lines[i++]
    if(!line.trim())continue
    const code=line.match(fence)
    if(code){
      const content:string[]=[]
      while(i<lines.length&&!/^\s*```\s*$/.test(lines[i]))content.push(lines[i++])
      if(i<lines.length)i++
      result.push({kind:'fence',lines:content,language:code[1]})
      continue
    }
    const name=line.match(heading)
    if(name){result.push({kind:'heading',lines:[name[1]]});continue}
    const kind=bullet.test(line)?'bullet':ordered.test(line)?'ordered':quote.test(line)?'quote':'paragraph'
    const list=kind==='bullet'?bullet:kind==='ordered'?ordered:kind==='quote'?quote:null
    if(list){
      const first=line.match(list)!
      const content=[first.at(-1)!]
      while(i<lines.length&&list.test(lines[i]))content.push(lines[i++].match(list)!.at(-1)!)
      result.push({kind,lines:content,start:kind==='ordered'?Number(first[1]):undefined})
      continue
    }
    const content=[line]
    while(i<lines.length&&lines[i].trim()&&![fence,heading,bullet,ordered,quote].some(p=>p.test(lines[i])))content.push(lines[i++])
    result.push({kind:'paragraph',lines:content})
  }
  return result
}

// The inbox writes started_at only after a real atomic claim. Do not infer it
// from posting to the queue, a status label, or a legacy turn's updated_at.
export function receivedAt(turn:{status:string;started_at?:string|null;created_at:string}):string|null {
  if(turn.status==='queued'||!turn.started_at)return null
  const started=Date.parse(turn.started_at),created=Date.parse(turn.created_at)
  return Number.isFinite(started)&&Number.isFinite(created)&&started>=created?turn.started_at:null
}
