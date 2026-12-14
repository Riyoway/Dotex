import { useContext, useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { ContextMenu as Context, DropdownMenu as Drop, Select } from 'radix-ui'
import {
  Check, ChevronDown, ChevronUp, Ellipsis, Folder, FolderInput, FolderOpen, FolderPlus,
  Pencil, Pin, PinOff, Plus, SquarePen, X
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ChatRow } from './ChatRow'
import { SidebarCreate, SidebarQuery } from './WorkDesk'
import { SidebarSection, useSidebarSections } from './SidebarSection'
import { canPlace, groupOf, homeOf, keyOf, planMove, rowsFor,
  type DirectoryChange, type Project, type Row, type Target, type Thread } from './organization'
import './organizer.css'

type Props = {
  projects: Project[]; threads: Thread[]; selected: string | null; ready: boolean
  rename:(id:string, title:string) => Promise<void>
  remove:(id:string) => Promise<void>
  onChange:(change:DirectoryChange) => void
}
type Editor = {kind:'thread'|'project'; id:string; project?:string} | {kind:'rename'|'move'; row:Row}
type DropMark = Target & {zone:string}
const normalized = (s:string) => s.normalize('NFKC').toLowerCase()
const feedback = (e:unknown) => e instanceof Error ? e.message : 'Couldn’t save. Try again.'

async function write(path:string, method:'POST'|'PATCH', data:unknown) {
  let result:Response
  try {
    result = await fetch('/api/' + path, {method, credentials:'same-origin',
      headers:{'content-type':'application/json'},body:JSON.stringify(data)})
  } catch { throw Error('Can’t reach Dotex. Check your connection and try again.') }
  if (result.status === 401) throw Error('Sign in to save your changes.')
  if (result.status === 404 || result.status === 409) throw Error('This list has changed. Refresh it and try again.')
  if (!result.ok || !result.headers.get('content-type')?.includes('application/json')) throw Error('Couldn’t save. Try again.')
  return result.json()
}

function Options({ context, row, siblings, open, relocate }: {
  context:boolean; row:Row; siblings:Row[]
  open:(editor:Editor)=>void; relocate:(row:Row,to:Target)=>void
}) {
  const Menu = context ? Context : Drop
  const index = siblings.indexOf(row)
  const previous = siblings[index-1]
  const following = siblings[index+1]
  return <>
    {row.kind === 'project' && <Menu.Item onSelect={() => open({kind:'thread',id:crypto.randomUUID(),project:row.id})}>
      <SquarePen/>New chat
    </Menu.Item>}
    <Menu.Item onSelect={() => relocate(row,{group:row.pinned ? homeOf(row) : 'pinned'})}>
      {row.pinned ? <PinOff/> : <Pin/>}{row.pinned ? 'Unpin' : 'Pin'}
    </Menu.Item>
    {row.kind === 'thread' && <Menu.Item onSelect={() => open({kind:'move',row})}><FolderInput/>Move to…</Menu.Item>}
    <Menu.Item disabled={!previous} onSelect={() => relocate(row,{group:groupOf(row),anchor:keyOf(previous),side:'before'})}>
      <ChevronUp/>Move up
    </Menu.Item>
    <Menu.Item disabled={!following} onSelect={() => relocate(row,{group:groupOf(row),anchor:keyOf(following),side:'after'})}>
      <ChevronDown/>Move down
    </Menu.Item>
    <Menu.Separator/>
    {row.kind === 'project' && <Menu.Item onSelect={() => open({kind:'rename',row})}><Pencil/>Rename</Menu.Item>}
  </>
}

function ProjectRow({row,expanded,toggle,create,commands}: {
  row:Row;expanded:boolean;toggle:()=>void;create:()=>void;commands:(context:boolean)=>ReactNode
}) {
  const Icon = expanded ? FolderOpen : Folder
  const closeMenu = (event:Event) => { if(document.querySelector('[data-organizer-dialog]')) event.preventDefault() }
  return <Context.Root>
    <Drop.Root>
      <Context.Trigger asChild>
        <div className="org-project">
          <button type="button" className="desk-entry" title={row.title} aria-expanded={expanded} onClick={toggle}>
            <Icon aria-hidden/><span>{row.title}</span>
          </button>
          <button type="button" className="org-icon" title="New chat in project" aria-label={'New chat in ' + row.title} onClick={create}><Plus/></button>
          <Drop.Trigger className="org-icon" aria-label={'Options for ' + row.title} title="Project options"><Ellipsis/></Drop.Trigger>
        </div>
      </Context.Trigger>
      <Drop.Portal>
        <Drop.Content className="chat-row-menu" align="end" collisionPadding={8} sideOffset={3} onCloseAutoFocus={closeMenu}>
          {commands(false)}
        </Drop.Content>
      </Drop.Portal>
    </Drop.Root>
    <Context.Portal>
      <Context.Content className="chat-row-menu" aria-label={'Options for ' + row.title} collisionPadding={8} onCloseAutoFocus={closeMenu}>
        {commands(true)}
      </Context.Content>
    </Context.Portal>
  </Context.Root>
}

function OrganizeDialog({ editor, projects, save, dismiss }: {
  editor:Editor; projects:Project[]; save:(title:string,project:string)=>Promise<void>; dismiss:()=>void
}) {
  const moving = editor.kind === 'move'
  const renaming = editor.kind === 'rename'
  const chat = editor.kind === 'thread'
  const initial = renaming ? editor.row.title : chat ? 'New chat' : ''
  const [title,setTitle] = useState(initial)
  const [project,setProject] = useState(chat ? editor.project ?? 'chats' : moving ? homeOf(editor.row) : 'chats')
  const [error,setError] = useState('')
  const [saving,setSaving] = useState(false)
  const lock = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const id = useId()
  const destinationLabel = id + '-destination'
  const dialogTitle = moving ? 'Move chat' : renaming ? 'Rename project' : chat ? 'New chat' : 'New project'
  const valid = moving ? groupOf(editor.row) !== project : title.trim().length > 0 && title.trim().length <= 100 && (!renaming || title.trim() !== initial)
  return <Dialog open onOpenChange={open => { if (!open && !lock.current) dismiss() }}>
    <DialogContent className="chat-row-dialog org-dialog" data-organizer-dialog="" showCloseButton={false}
      onOpenAutoFocus={e => {
        if (input.current) {e.preventDefault();input.current.focus();input.current.select()}
      }}
      onEscapeKeyDown={e => {if (lock.current) e.preventDefault()}}
      onInteractOutside={e => {if (lock.current) e.preventDefault()}}>
      <DialogTitle>{dialogTitle}</DialogTitle>
      <DialogDescription className={moving ? '' : 'sr-only'}>
        {moving ? 'Choose where to put “' + editor.row.title + '”.' + (editor.row.pinned ? ' Moving it will unpin it.' : '') :
          'Enter a name up to 100 characters long.'}
      </DialogDescription>
      <form aria-busy={saving} onSubmit={async e => {
        e.preventDefault()
        if (!valid || lock.current) return
        lock.current = true
        setError('');setSaving(true)
        try { await save(title.trim(),project);dismiss() }
        catch (cause) { setError(feedback(cause)) }
        finally { lock.current = false; setSaving(false) }
      }}>
        {!moving && <div className="chat-name">
          <label htmlFor={id}>{chat ? 'Chat name' : 'Project name'}</label>
          <span>{title.length} / 100</span>
          <Input id={id} ref={input} autoComplete="off" placeholder={chat ? 'Untitled chat' : 'Name your project'}
            maxLength={100} required readOnly={saving} value={title} onChange={e => {setTitle(e.target.value);setError('')}}/>
        </div>}
        {(moving || (chat && projects.length > 0)) && <div className="org-destination">
          <label id={destinationLabel} htmlFor={destinationLabel + '-trigger'}>{moving ? 'Move to' : 'Location'}</label>
          <Select.Root disabled={saving} value={project} onValueChange={setProject}>
            <Select.Trigger id={destinationLabel + '-trigger'} aria-labelledby={destinationLabel} className="org-select-trigger">
              <Select.Value/><Select.Icon asChild><ChevronDown aria-hidden/></Select.Icon>
            </Select.Trigger>
            <Select.Portal>
              <Select.Content className="org-select-menu" position="popper" align="start" sideOffset={5} collisionPadding={10}>
                <Select.Viewport>
                  {[{id:'chats',title:'Chats (no project)'},...projects].map(option =>
                    <Select.Item className="org-select-option" key={option.id} value={option.id}>
                      <Select.ItemText>{option.title}</Select.ItemText>
                      <Select.ItemIndicator asChild><Check aria-hidden/></Select.ItemIndicator>
                    </Select.Item>
                  )}
                </Select.Viewport>
              </Select.Content>
            </Select.Portal>
          </Select.Root>
        </div>}
        {error && <p role="alert" className="chat-row-error">{error}</p>}
        <div className="chat-row-actions">
          <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={dismiss}>Cancel</Button>
          <Button type="submit" size="sm" disabled={!valid || saving}>{saving ? 'Saving…' : moving ? 'Move' : renaming ? 'Save' : 'Create'}</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>
}

export function Organizer({ projects, threads, selected, ready, rename, remove, onChange }: Props) {
  const query = useContext(SidebarQuery)
  const creation = useContext(SidebarCreate)
  const sidebar = useSidebarSections()
  const [editor,setEditor] = useState<Editor|null>(null)
  const [hidden,setHidden] = useState<Set<string>>(() => new Set())
  const [drag,setDrag] = useState('')
  const [mark,setMark] = useState<DropMark|null>(null)
  const [error,setError] = useState('')
  const [saving,setSaving] = useState(false)
  const gesture = useRef<{pointer:number; source:string; x:number; y:number; moved:boolean}|null>(null)
  const ignoreClick = useRef(false)
  const lock = useRef(false)
  const rows = rowsFor(threads,projects)
  const byGroup = new Map<string,Row[]>()
  for (const row of rows) {
    const key = groupOf(row)
    if (!byGroup.has(key)) byGroup.set(key,[])
    byGroup.get(key)!.push(row)
  }
  const group = (id:string) => byGroup.get(id) ?? []
  const matches = (row:Row) => !query || normalized(row.title).includes(query)
  const visible = (row:Row) => matches(row) || (row.kind === 'project' && group(row.id).some(matches))
  const activeFolder = threads.find(t => t.id === selected && !t.pinned)?.project_id
  const open = (next:Editor) => { setError(''); setEditor(next) }
  const add = (kind:'thread'|'project',project?:string) => open({kind,project,id:crypto.randomUUID()})
  function reveal(id:string) {
    setHidden(before => {
      if (!before.has(id)) return before
      const next = new Set(before)
      next.delete(id)
      return next
    })
  }
  useEffect(() => { if (activeFolder) reveal(activeFolder) },[activeFolder,selected])
  useEffect(() => {
    if (creation.kind) { add(creation.kind); creation.clear() }
  },[creation.kind])

  async function run(work:()=>Promise<void>) {
    if (!ready || lock.current) throw Error('Can’t save right now. Wait a moment and try again.')
    lock.current = true
    setSaving(true);setError('')
    try { await work() }
    finally { lock.current = false;setSaving(false) }
  }
  async function persist(row:Row,target:Target) {
    const patches = planMove(rows,row,target)
    if (patches.length) {
      const result = await write('organizer','PATCH',{items:patches})
      if (!result.updated) throw Error('Couldn’t confirm this move. Refresh the list.')
      onChange({patches})
    }
    reveal(target.group)
    if (target.group !== 'pinned') sidebar.reveal(target.group === 'chats' ? 'chats' : 'projects')
  }
  function relocate(row:Row,target:Target) {
    void run(() => persist(row,target)).catch(cause => setError(feedback(cause)))
  }
  async function save(title:string,location:string) {
    if (!editor) return
    await run(async () => {
      if (editor.kind === 'move') return persist(editor.row,{group:location})
      if (editor.kind === 'thread') {
        const project_id = location === 'chats' ? null : location
        const result = await write('chat-threads','POST',{id:editor.id,title,project_id})
        if (result.thread?.id !== editor.id) throw Error('Couldn’t confirm the new chat. Try again.')
        if (project_id) reveal(project_id)
        sidebar.reveal(project_id ? 'projects' : 'chats')
        onChange({thread:result.thread})
        return
      }
      const id = 'row' in editor ? editor.row.id : editor.id
      const result = editor.kind === 'rename'
        ? await write('projects/'+encodeURIComponent(id),'PATCH',{title})
        : await write('projects','POST',{id,title})
      if (result.project?.id !== id) throw Error('Couldn’t confirm the project. Try again.')
      onChange({project:result.project})
      if (editor.kind === 'project') sidebar.reveal('projects')
    })
  }

  // Native link dragging can take precedence over a draggable parent.
  // Capture the actual link/button so taps still navigate; only a deliberate
  // mouse/pen movement becomes a drag. Touch keeps native scroll + menus.
  function startDrag(e:PointerEvent<HTMLElement>,row:Row) {
    if (!ready || saving || query || e.pointerType === 'touch' || !e.isPrimary ||
      e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    const control = (e.target as Element).closest('a,button')
    if (!control || control.matches('.org-icon,.chat-more')) return
    control.setPointerCapture(e.pointerId)
    ignoreClick.current = false
    gesture.current = {pointer:e.pointerId,source:keyOf(row),x:e.clientX,y:e.clientY,moved:false}
  }
  function destination(e:PointerEvent<HTMLElement>,from:Row):DropMark|null {
    const el = document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-org-zone]')
    if (!el || !e.currentTarget.contains(el)) return null
    const zone = el.dataset.orgZone!
    if (el.dataset.orgGroup) {
      const group = el.dataset.orgGroup
      return canPlace(from,group) ? {zone,group} : null
    }
    const row = rows.find(item => keyOf(item) === zone)
    if (!row || keyOf(row) === keyOf(from)) return null
    const bounds = el.getBoundingClientRect()
    const y = (e.clientY - bounds.top) / bounds.height
    if (from.kind === 'thread' && row.kind === 'project' &&
      (!row.pinned || (y > .22 && y < .78))) return {zone,group:row.id}
    const group = groupOf(row)
    if (!canPlace(from,group)) return null
    const same = groupOf(from) === group
    const before = same && y > .33 && y < .67 ? rows.indexOf(from) > rows.indexOf(row) : y < .5
    return {zone,group,anchor:zone,side:before ? 'before' : 'after'}
  }
  function stopDrag() {
    gesture.current = null
    setDrag('');setMark(null)
  }
  function track(e:PointerEvent<HTMLElement>,done:boolean) {
    const state = gesture.current
    if (!state || state.pointer !== e.pointerId) return
    if (!state.moved && Math.hypot(e.clientX-state.x,e.clientY-state.y) < 5) {
      if (done) stopDrag()
      return
    }
    e.preventDefault()
    state.moved = true
    ignoreClick.current = true
    const from = rows.find(row => keyOf(row) === state.source)
    if (!from) {stopDrag();return}
    const target = destination(e,from)
    if (done) {
      stopDrag()
      window.setTimeout(() => {ignoreClick.current = false},0)
      if (target) relocate(from,target)
      return
    }
    setDrag(state.source)
    if (mark?.zone !== target?.zone || mark?.side !== target?.side || mark?.group !== target?.group) setMark(target)
    const tree = e.currentTarget.closest('.desk-tree')
    if (tree) {
      const rect = tree.getBoundingClientRect()
      if (e.clientY < rect.top + 25) tree.scrollTop -= 12
      else if (e.clientY > rect.bottom - 25) tree.scrollTop += 12
    }
  }
  function dropZone(zone:string,group?:string) {
    return {
      'data-org-zone':zone, 'data-org-group':group,
      'data-target':mark?.zone === zone ? mark.side ?? 'inside' : undefined
    }
  }
  function renderRow(row:Row) {
    const key = keyOf(row)
    const siblings = group(groupOf(row))
    const commands = (context:boolean) => <Options {...{context,row,siblings,open,relocate}}/>
    const children = row.kind === 'project' ? group(row.id).filter(child => matches(row) || matches(child)) : []
    const expanded = !!query || !hidden.has(row.id)
    return <div key={key} className="org-item">
      <div className="org-row" data-dragging={drag === key || undefined} {...dropZone(key)}
        onPointerDown={e => startDrag(e,row)} onDragStart={e => e.preventDefault()}>
        {row.kind === 'thread'
          ? <ChatRow title={row.title} href={'#requests/'+row.id} selected={selected === row.id}
              rename={value => rename(row.id,value)} remove={() => remove(row.id)} commands={commands}/>
          : <ProjectRow row={row} expanded={expanded} create={() => add('thread',row.id)} commands={commands}
              toggle={() => {
                if (expanded) setHidden(before => new Set(before).add(row.id))
                else reveal(row.id)
              }}/>}
      </div>
      {row.kind === 'project' && expanded && <div className="org-children" role="group" aria-label={row.title}>
        {children.map(renderRow)}
        {!children.length && <button className="org-empty" type="button" onClick={() => add('thread',row.id)}
          {...dropZone('folder:'+row.id,row.id)}>New chat in project</button>}
      </div>}
    </div>
  }

  const sections = [['pinned','Pinned'],['projects','Projects'],['chats','Chats']] as const
  return <nav className="organizer" aria-label="Chats and projects" aria-busy={saving}
    data-moving={!!drag || undefined}
    onPointerMove={e => track(e,false)} onPointerUp={e => track(e,true)}
    onPointerCancel={stopDrag} onLostPointerCapture={stopDrag}
    onClickCapture={e => {
      if (ignoreClick.current && e.detail) { e.preventDefault();e.stopPropagation();ignoreClick.current = false }
    }}>
    <button type="button" className="desk-entry log-requests" onClick={() => add('thread')}>
      <SquarePen aria-hidden/>New chat
    </button>
    {error && <div role="alert" className="org-error"><span>{error}</span>
      <button type="button" className="org-icon" onClick={() => setError('')} aria-label="Dismiss"><X/></button></div>}
    {sections.map(([id,label]) => {
      const items = group(id).filter(visible)
      if (query && !items.length) return null
      return <section key={id} className="org-section" aria-label={label}>
        {id === 'pinned' ? <>
          <div className="org-heading" {...dropZone('section:'+id,id)}><h2>{label}</h2><Pin aria-hidden/></div>
          {items.map(renderRow)}
        </> : <SidebarSection section={id} title={label} headingProps={{...dropZone('section:'+id,id)}}
          actions={id === 'projects'
            ? <button type="button" className="org-icon" aria-label="New project" title="New project" onClick={() => add('project')}><FolderPlus/></button>
            : <button type="button" className="org-icon" aria-label="Create a chat" title="New chat" onClick={() => add('thread')}><Plus/></button>}>
          {items.map(renderRow)}
          {!items.length && <button type="button" className="org-empty"
            {...dropZone('empty:'+id,id)}
            onClick={() => add(id === 'projects' ? 'project' : 'thread')}>
            {id === 'projects' ? 'Create a project' : 'Start a chat'}
          </button>}
        </SidebarSection>}
      </section>
    })}
    {query && !rows.some(visible) && <p className="desk-missing">No matching chats or projects</p>}
    {editor && <OrganizeDialog editor={editor} projects={projects} save={save} dismiss={() => setEditor(null)}/>}
  </nav>
}
