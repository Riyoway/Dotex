import { createContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDown, Bell, CircleHelp, CalendarCheck, Check, ChevronDown, ChevronLeft, ChevronRight, CircleCheck,
  CircleDot, CirclePause, Copy, Ellipsis, Folder, FolderOpen, FolderPlus, House, LibraryBig, Link2, Menu,
  MessagesSquare, PanelLeft, Search, SearchX, SquarePen, X
} from 'lucide-react'
import { DropdownMenu as Drop, Menubar as Bar } from 'radix-ui'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { areaName, states, type Work, type WorkStatus } from './work-log'
import { useLiveWorkLog } from './useLiveWorkLog'
import { SidebarSection, SidebarSectionsProvider } from './SidebarSection'

// The request store stays in RequestsProvider. Only the live text filter crosses into ChatRow.
export const SidebarQuery = createContext('')
export const SidebarCreate = createContext<{
  kind: 'thread' | 'project' | null; clear: () => void
}>({kind:null, clear:() => {}})
type Panel = 'home' | 'chats' | 'work' | 'links'
const sections = { home:'Home', chats:'Chats', work:'Work log', links:'Links' } as const
const shortcuts = { home:House, chats:MessagesSquare, work:CalendarCheck, links:LibraryBig }
const panelKeys = Object.keys(sections) as Panel[]
type Props = { requestAction?: ReactNode; composer?: (active:boolean) => ReactNode; requestsPane?: ReactNode; chatLinks?: ReactNode; chatHeading?: ReactNode }
type Filter = WorkStatus | 'all'
const filters = ['all', ...Object.keys(states) as WorkStatus[]] as const
const labels = {all:'All', ...states}
const icons = {active:CircleDot, waiting:CirclePause, done:CircleCheck}
const normalize = (s: string) => s.trim().normalize('NFKC').toLowerCase()
const address = (id: string) => '#work/' + encodeURIComponent(id)
function currentRoute() {
  const hash = typeof window === 'undefined' ? '' : window.location.hash
  return hash === '#work' || hash.startsWith('#requests/') || hash.startsWith('#work/') ? hash : '#requests'
}
const date = (s: string) => s.replaceAll('-', '/')
function updatedLabel(item: Work) {
  if (!item.updated_at) return date(item.updated)
  const stamp = new Date(item.updated_at)
  const two = (n:number) => String(n).padStart(2,'0')
  return stamp.getFullYear() + '/' + two(stamp.getMonth()+1) + '/' + two(stamp.getDate()) +
    ' ' + two(stamp.getHours()) + ':' + two(stamp.getMinutes())
}

function matches(item: Work, filter: Filter, query: string) {
  return (filter === 'all' || item.status === filter) && (!query || normalize([
    item.title,item.area,areaName(item.area),item.summary,item.next ?? '',...item.milestones.map(m => m.text)
  ].join(' ')).includes(query))
}

function Status({ status }: { status: WorkStatus }) {
  const Icon = icons[status]
  return <span className={'log-state ' + status} role="status"><Icon aria-hidden/>{states[status]}</span>
}

// The source is newest first within each day. Show only actual log entries;
// never turn a job title or its summary into a made-up user message.
function RecordThread({ item }: { item: Work }) {
  const entries = [...item.milestones].reverse().sort((a,b) => a.date.localeCompare(b.date))
  return <article className="log-thread" aria-label="Work details">
    {entries.map((entry,i) => {
      const newDay = entry.date !== entries[i-1]?.date
      return <div className="log-entry" key={entry.date + i}>
        {newDay && <time className="thread-date" dateTime={entry.date}>{date(entry.date)}</time>}
        <div className="log-line">
          {newDay && <img src="/desk.svg" alt="" width="21" height="21"/>}
          <div>
            {newDay && <span className="log-author">Dot<span>Work log</span></span>}
            <p>{entry.text}</p>
          </div>
        </div>
      </div>
    })}
    <section className="log-latest">
      <div className="log-author"><img src="/desk.svg" alt="" width="21" height="21"/>Dot
        <span>{item.status === 'done' ? 'Result' : 'Current status'}</span>
        <time dateTime={item.updated_at ?? item.updated}
          title={item.updated_at ? new Date(item.updated_at).toString() : undefined}>Updated {updatedLabel(item)}</time>
      </div>
      <p>{item.summary}</p>
      {item.next && <section className="log-next"><h2>Next step</h2><p>{item.next}</p></section>}
      {!!item.links?.length && <nav aria-label="Links" className="log-links">
        {item.links.map(link => <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer">
          <Link2 aria-hidden/>{link.label}<span className="sr-only"> (opens in a new tab)</span>
        </a>)}
      </nav>}
    </section>
  </article>
}

function LinkButton({ hash }: { hash: string }) {
  const [state,setState] = useState<'copied' | 'manual' | null>(null)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!state) return
    if (state === 'manual') input.current?.select()
    const id = window.setTimeout(() => setState(null),state === 'copied' ? 1900 : 15000)
    return () => window.clearTimeout(id)
  },[state])
  const href = typeof window === 'undefined' ? hash : new URL(hash,window.location.href).href
  async function copy() {
    try { await navigator.clipboard.writeText(href); setState('copied') }
    catch { setState('manual') }
  }
  return <div className="log-copy">
    <Button variant="ghost" size="icon-sm" aria-label="Copy thread link" title="Copy link" onClick={copy}>
      {state === 'copied' ? <Check/> : <Copy/>}
    </Button>
    {state === 'copied' && <span role="status">Link copied</span>}
    {state === 'manual' && <input value={href} readOnly ref={input} aria-label="Copy this link manually"
      onFocus={e => e.currentTarget.select()} onBlur={() => setState(null)}/>}
  </div>
}

// Keep ← / → inside this desk, never navigate a signed-in tab to another site.
function useThreadHistory(route: string) {
  const current = route || '#requests'
  const [history,setHistory] = useState({ stack:[current], index:0 })
  useEffect(() => {
    setHistory(old => {
      if (old.stack[old.index] === current) return old
      if (old.stack[old.index - 1] === current) return {...old,index:old.index - 1}
      if (old.stack[old.index + 1] === current) return {...old,index:old.index + 1}
      const stack = [...old.stack.slice(0,old.index + 1),current].slice(-60)
      return {stack,index:stack.length - 1}
    })
  },[current])
  function move(direction: number) {
    const next = history.stack[history.index + direction]
    if (next) window.location.hash = next
  }
  return {back:history.index > 0, forward:history.index + 1 < history.stack.length, move}
}

function FolderGroup({ name, children }: { name: string; children: ReactNode }) {
  const [open,setOpen] = useState(true)
  const Icon = open ? FolderOpen : Folder
  return <section className="desk-folder">
    <button className="desk-entry folder-toggle" type="button" aria-expanded={open}
      title={name} onClick={() => setOpen(!open)}>
      <Icon aria-hidden/><span>{name}</span><ChevronDown aria-hidden className="folder-toggle-hint"/>
    </button>
    {open && <div className="folder-children">{children}</div>}
  </section>
}

function AppMenu({title, children}: {title:string; children:ReactNode}) {
  return <Bar.Menu>
    <Bar.Trigger>{title}</Bar.Trigger>
    <Bar.Portal><Bar.Content align="start" sideOffset={2} collisionPadding={6} className="desktop-popup">
      {children}
    </Bar.Content></Bar.Portal>
  </Bar.Menu>
}

function Popup({trigger, children}: {trigger:ReactNode; children:ReactNode}) {
  return <Drop.Root>
    <Drop.Trigger asChild>{trigger}</Drop.Trigger>
    <Drop.Portal><Drop.Content sideOffset={3} collisionPadding={7} align="start" className="desktop-popup">
      {children}
    </Drop.Content></Drop.Portal>
  </Drop.Root>
}

export function WorkDesk({ requestAction, composer, requestsPane, chatLinks, chatHeading }: Props) {
  const {ordered,connection,refreshWork} = useLiveWorkLog()
  const [route,setRoute] = useState(currentRoute)
  const journey = useThreadHistory(route)
  const [panel,setPanel] = useState<Panel>('home')
  const [searching,setSearching] = useState(false)
  const [createKind,setCreateKind] = useState<'thread'|'project'|null>(null)
  const [help,setHelp] = useState(false)
  const [filter,setFilter] = useState<Filter>('all')
  const [query,setQuery] = useState('')
  const [drawer,setDrawer] = useState(false)
  const [collapsed,setCollapsed] = useState(false)
  const scroll = useRef<HTMLDivElement>(null)
  const messages = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  const [awayFromLatest,setAwayFromLatest] = useState(false)
  const hasRequests = requestsPane !== undefined && requestsPane !== null
  const requests = hasRequests && (!route || route === '#requests' || route.startsWith('#requests/'))
  const text = normalize(query)
  const list = ordered.filter(w => matches(w,filter,text))
  const groups = [...new Set(list.map(w => w.area))]
  const resources = ordered.filter(w => w.links?.length && (!text || normalize([w.title,...w.links.map(l => l.label)].join(' ')).includes(text)))
  const showChats = panel === 'home' || panel === 'chats'
  const showLogs = panel === 'home' || panel === 'work'
  // Filters apply to the sidebar, never to the open thread. A status change
  // may hide the selected row without navigating away from its work details.
  const direct = route.startsWith('#work/')
  const item = direct ? ordered.find(w => address(w.id) === route) : list[0]
  const shown = requests ? (route || '#requests') : item ? address(item.id) : '#empty'
  const chatComposer = requests && !!composer

  function clear() { setFilter('all'); setQuery('') }
  useEffect(() => {
    function navigate() {
      const hash = currentRoute()
      setRoute(hash)
      if (hash === '#requests' || hash.startsWith('#requests/')) setPanel(previous => previous === 'work' || previous === 'links' ? 'home' : previous)
      if (hash === '#work' || hash.startsWith('#work/')) setPanel(previous => previous === 'chats' || previous === 'links' ? 'home' : previous)
      setDrawer(false)
    }
    window.addEventListener('hashchange',navigate)
    return () => window.removeEventListener('hashchange',navigate)
  },[])

  // The transcript scrolls independently from the composer. New receipts
  // stay visible at the end without stealing the position of a reader above.
  useLayoutEffect(() => {
    const viewport = scroll.current
    const content = messages.current
    if (!viewport || !content) return
    atEnd.current = true
    setAwayFromLatest(false)
    const follow = () => { if (atEnd.current) viewport.scrollTop = viewport.scrollHeight }
    follow()
    if (!('ResizeObserver' in window)) return
    const observer = new ResizeObserver(follow)
    observer.observe(content)
    observer.observe(viewport)
    return () => observer.disconnect()
  },[shown])

  function choose(hash: string) {
    setDrawer(false)
    if (hash === shown && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight
    setRoute(hash)
  }

  function browse(next: Panel) {
    setPanel(next); setCollapsed(false); setSearching(false); clear()
    if (next === 'work' && requests) window.location.hash = '#work'
    if (next === 'chats' && !requests && hasRequests) window.location.hash = '#requests'
  }
  function browseStatus(status: Filter) {
    browse('work'); setFilter(status)
  }
  function find() {
    setCollapsed(false)
    setSearching(true)
    const mobile = window.matchMedia('(max-width: 49rem)').matches
    if (mobile) setDrawer(true)
    // Defer until the launching menu has finished restoring keyboard focus.
    requestAnimationFrame(() => {
      const pane = mobile ? '.log-drawer' : '.log-rail'
      document.querySelector<HTMLInputElement>(pane + ' .log-search input')?.focus()
    })
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.isComposing || e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k') return
      if (document.querySelector('[role="dialog"]:not(.log-drawer),[role="alertdialog"]')) return
      e.preventDefault()
      find()
    }
    window.addEventListener('keydown',shortcut)
    return () => window.removeEventListener('keydown',shortcut)
  },[])

  const viewMenu = panelKeys.map(key => {
    const Icon = shortcuts[key]
    return <Drop.Item key={key} onSelect={() => browse(key)}>
      <Icon aria-hidden/>{sections[key]}{panel === key && <Check className="popup-check" aria-hidden/>}
    </Drop.Item>
  })

  const commands = <header className="desk-commands">
    <button type="button" title="Toggle sidebar" aria-label={collapsed ? 'Show sidebar' : 'Hide sidebar'}
      aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}><PanelLeft/></button>
    <button type="button" aria-label="Back" title="Back" disabled={!journey.back} onClick={() => journey.move(-1)}><ChevronLeft/></button>
    <button type="button" aria-label="Forward" title="Forward" disabled={!journey.forward} onClick={() => journey.move(1)}><ChevronRight/></button>
    <Bar.Root aria-label="Dotex menu">
      <AppMenu title="File">
        {hasRequests && <Bar.Item onSelect={() => { browse('home');setCreateKind('thread') }}><SquarePen/>New chat</Bar.Item>}
        {chatLinks && <Bar.Item onSelect={() => { browse('home');setCreateKind('project') }}><FolderPlus/>New project</Bar.Item>}
        <Bar.Item onSelect={() => browse('links')}><LibraryBig/>Links</Bar.Item>
      </AppMenu>
      <AppMenu title="Edit">
        <Bar.Item onSelect={find}><Search/>Search<kbd>Ctrl K</kbd></Bar.Item>
        <Bar.Item onSelect={() => { clear(); setSearching(false) }} disabled={!searching && filter === 'all'}>Clear filters</Bar.Item>
      </AppMenu>
      <AppMenu title="View">
        {panelKeys.map(key => <Bar.Item key={key} onSelect={() => browse(key)}>
          {sections[key]}{panel === key && <Check className="popup-check"/>}
        </Bar.Item>)}
        <Bar.Separator/>
        <Bar.Item onSelect={() => setCollapsed(!collapsed)}><PanelLeft/>{collapsed ? 'Show sidebar' : 'Hide sidebar'}</Bar.Item>
      </AppMenu>
      <AppMenu title="Help">
        <Bar.Item onSelect={() => setHelp(true)}>Using Dotex</Bar.Item>
      </AppMenu>
    </Bar.Root>
  </header>

  const dock = <nav className="desk-dock" aria-label="Dotex views">
    {panelKeys.map(key => {
      const Icon = shortcuts[key]
      return <button key={key} aria-pressed={panel === key && !collapsed} title={sections[key]} aria-label={sections[key]}
        onClick={() => browse(key)}><Icon aria-hidden/></button>
    })}
    <button title="Search (Ctrl K)" aria-label="Search sidebar" aria-pressed={searching && !collapsed} onClick={find}><Search/></button>
    <Popup trigger={<button title="More" aria-label="More"><Ellipsis/></button>}>
      <Drop.Item onSelect={() => browseStatus('active')}><CircleDot/>Work in progress</Drop.Item>
      <Drop.Item onSelect={() => browseStatus('waiting')}><CirclePause/>Awaiting review</Drop.Item>
      <Drop.Item onSelect={() => browseStatus('done')}><CircleCheck/>Completed work</Drop.Item>
    </Popup>
    <hr/>
    <button title="Help" aria-label="Help" onClick={() => setHelp(true)}><CircleHelp aria-hidden/></button>
  </nav>

  const rail = <div className="log-rail-inner">
    <div className="log-brand">
      <Popup trigger={<button className="desk-brand-name" aria-label="Switch Dotex view">
        Dotex<ChevronDown aria-hidden/>
      </button>}>{viewMenu}</Popup>
      <button type="button" className="desk-bell" aria-label="Show work awaiting review" title="Awaiting review"
        aria-pressed={panel === 'work' && filter === 'waiting'} onClick={() => {
          if (panel === 'work' && filter === 'waiting') browse('home')
          else browseStatus('waiting')
        }}><Bell aria-hidden/></button>
      <button type="button" className="desk-find" aria-label="Search" title="Search (Ctrl K)" aria-expanded={searching}
        onClick={() => { if (searching) {setQuery('');setSearching(false)} else find() }}><Search aria-hidden/></button>
      <button type="button" aria-label="Close sidebar" className="desk-dismiss" onClick={() => setDrawer(false)}><X/></button>
    </div>
    {searching && <div className="log-search">
      <Search aria-hidden/>
      <Input type="search" value={query} onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault(); e.stopPropagation(); setSearching(false); setQuery('')
          e.currentTarget.closest('.log-rail-inner')?.querySelector<HTMLButtonElement>('.desk-find')?.focus()
        } }}
        placeholder={panel === 'home' ? 'Search chats and work' : 'Search ' + sections[panel].toLowerCase()} aria-label="Search sidebar"/>
      <button aria-label="Close search" onClick={() => { setQuery(''); setSearching(false) }}><X/></button>
    </div>}
    <div className="desk-tree" key={panel}>
      {showChats && <>
        {hasRequests && !chatLinks && <a className="desk-entry log-requests" href="#requests" aria-current={shown === '#requests' ? 'page' : undefined}
          onClick={() => choose('#requests')}><SquarePen aria-hidden/>New chat</a>}
        <SidebarQuery.Provider value={text}>
          <div className="desk-chats" onClick={e => {
            if (e.target instanceof Element && e.target.closest('a[href^="#requests/"]')) setDrawer(false)
          }}>
            <SidebarCreate.Provider value={{kind:createKind,clear:() => setCreateKind(null)}}>
              {chatLinks}
            </SidebarCreate.Provider>
          </div>
        </SidebarQuery.Provider>
      </>}
      {showLogs && <section className="log-browser" aria-label="Work items">
        <SidebarSection section="work" title="Work log">
        {panel === 'work' && <div className="log-filters" role="group" aria-label="Filter by status">
          {filters.map(f => <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>{labels[f]}</button>)}
        </div>}
        {connection === 'stale' && <div className="log-stale" role="status">
          Showing saved updates<button type="button" onClick={refreshWork}>Retry</button>
        </div>}
        {groups.map(group => <FolderGroup name={areaName(group)} key={group + (text ? '-search' : '')}>
          {list.filter(w => w.area === group).map(w => {
            const Icon = icons[w.status]
            return <a key={w.id} href={address(w.id)} aria-current={shown === address(w.id) ? 'page' : undefined}
              onClick={() => choose(address(w.id))} className="desk-entry log-item"
              title={w.title + ' · ' + states[w.status] + ' · Updated ' + updatedLabel(w)}>
              <span>{w.title}</span><Icon aria-hidden className={'log-item-state ' + w.status}/>
              <span className="sr-only">{states[w.status]}</span>
            </a>
          })}
        </FolderGroup>)}
        {!list.length && <div className="log-no-match"><p>No matching work</p><button onClick={clear}>Clear filters</button></div>}
        </SidebarSection>
      </section>}
      {panel === 'links' && <nav aria-label="Links">
        {resources.map(w => <FolderGroup name={w.title} key={w.id}>
          {w.links?.map(link => <a className="desk-entry log-item" href={link.url} target="_blank" rel="noopener noreferrer" key={link.url}>
            <span>{link.label}</span><span className="sr-only"> (opens in a new tab)</span>
          </a>)}
        </FolderGroup>)}
        {!resources.length && <p className="desk-missing">No matching links</p>}
      </nav>}
    </div>
  </div>

  return <SidebarSectionsProvider><div className="work-shell" data-collapsed={collapsed}>
    {commands}
    {dock}
    <aside className="log-rail">{rail}</aside>
    <Sheet open={drawer} onOpenChange={setDrawer}>
      <SheetContent className="log-drawer" side="left" showCloseButton={false} onOpenAutoFocus={event => {
        event.preventDefault()
        const target = searching ? '.log-search input' : '.desk-dismiss'
        document.querySelector<HTMLElement>('.log-drawer ' + target)?.focus()
      }}>
        <SheetTitle className="sr-only">Threads</SheetTitle>
        <SheetDescription className="sr-only">Switch between chats and the work log.</SheetDescription>
        {dock}{rail}
      </SheetContent>
    </Sheet>
    <Dialog open={help} onOpenChange={setHelp}>
      <DialogContent className="desktop-guide">
        <DialogTitle>Using Dotex</DialogTitle>
        <DialogDescription>Use the sidebar to switch between chats, work logs and links.</DialogDescription>
        <p>Start a new chat for each topic. To rename or delete a chat, right-click its name or choose “…” next to it.</p>
        <p>Create a project with the + beside Projects. Drag chats into folders or Pinned, or open “…” to move or pin them.</p>
        <p>Use Search or press Ctrl + K to find a chat or work item. The bell shows work awaiting review.</p>
        <p>Dotex checks for work updates every 30 seconds while this tab is visible. Your chat history stays separate.</p>
      </DialogContent>
    </Dialog>
    <main className="log-main">
      <header className="log-heading">
        <Button variant="ghost" size="icon-sm" className="log-menu" onClick={() => setDrawer(true)} aria-label="Open sidebar"><Menu/></Button>
        <h1 className={requests?'request-heading':undefined}>{requests ? (chatHeading??'Chat') : item?.title ?? 'Work log'}</h1>
        {!requests && item && <Status status={item.status}/>}
        <div className="log-actions">
          {requests && requestAction}
          {shown !== '#empty' && <LinkButton key={shown} hash={shown}/>}
        </div>
      </header>
      <div className="log-scroll" ref={scroll} onScroll={event => {
        const node = event.currentTarget
        atEnd.current = node.scrollHeight - node.scrollTop - node.clientHeight < 55
        setAwayFromLatest(!atEnd.current)
      }}>
        <div className="log-messages" ref={messages} key={shown}>
          {requests ? requestsPane : item ? <RecordThread item={item}/> : direct ?
            <div className="log-empty" role="status">
              {connection === 'loading' ? <p>Loading work details…</p> : <>
                <SearchX aria-hidden/><p>{connection === 'stale' ? 'Couldn’t load this work item.' : 'This work item isn’t available.'}</p>
                <Button variant="outline" onClick={refreshWork}>Retry</Button>
              </>}
            </div> :
            <div className="log-empty" role="status"><SearchX aria-hidden/><p>No work matches these filters.</p>
              <Button variant="outline" onClick={clear}>Clear filters</Button>
            </div>}
        </div>
      </div>
      {composer && <div className="log-compose" hidden={!chatComposer}>
        {awayFromLatest&&chatComposer&&<button type="button" className="transcript-latest" aria-label="Jump to latest message" title="Jump to latest message"
          onClick={()=>{
            const node=scroll.current
            if(node)node.scrollTo({top:node.scrollHeight,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
          }}><ArrowDown aria-hidden/></button>}
        <div>{composer(chatComposer)}</div></div>}
      {!requests && <div className="log-note">Work log is read-only. Start a chat to send a message.</div>}
    </main>
  </div></SidebarSectionsProvider>
}
