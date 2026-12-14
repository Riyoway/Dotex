import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ContextMenu, DropdownMenu } from 'radix-ui'
import { Ellipsis, MessageCircle, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import './chat-row.css'

type Props = {
  title: string
  href: string
  selected: boolean
  rename: (next: string) => Promise<void>
  remove: () => Promise<void>
  commands?: (context:boolean) => ReactNode
}
type Action = 'rename' | 'remove'
const LIMIT = 100

export function ChatRow({ title, href, selected, rename, remove, commands:extra }: Props) {
  const [action,setAction] = useState<Action | null>(null)
  const [draft,setDraft] = useState('')
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [menuOpen,setMenuOpen] = useState(false)
  const link = useRef<HTMLAnchorElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const focusBack = useRef<HTMLElement | null>(null)
  const fallback = useRef<HTMLElement | null>(null)
  const opening = useRef(false)
  const saving = useRef(false)
  const field = useId()
  const next = draft.trim()
  const renaming = action === 'rename'
  const canSave = !busy && (!renaming || (!!next && next.length <= LIMIT && next !== title))

  function begin(mode: Action, fromLink: boolean) {
    opening.current = true
    focusBack.current = fromLink ? link.current : more.current
    fallback.current = null
    setError('')
    setDraft(title)
    setAction(mode)
  }
  function commands(fromLink: boolean) {
    const Menu = fromLink ? ContextMenu : DropdownMenu
    return <>
      {extra?.(fromLink)}
      <Menu.Item onSelect={() => begin('rename',fromLink)}><Pencil aria-hidden/>Rename</Menu.Item>
      <Menu.Separator/>
      <Menu.Item onSelect={() => begin('remove',fromLink)}><Trash2 aria-hidden/>Delete</Menu.Item>
    </>
  }
  function closeMenu(event: Event) {
    // Menu focus restoration must not steal focus from the incoming dialog.
    if (opening.current || document.querySelector('[data-organizer-dialog]')) event.preventDefault()
  }
  function dismiss() {
    if (!saving.current) setAction(null)
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!action || saving.current || !canSave) return
    saving.current = true
    setBusy(true)
    setError('')
    try {
      if (renaming) {
        await rename(next)
      } else {
        // Deletion can unmount this row before its promise resolves.
        const row = link.current?.closest('.org-row') ?? link.current?.parentElement
        fallback.current = row?.nextElementSibling?.querySelector('a') ??
          row?.previousElementSibling?.querySelector('a') ??
          row?.closest('.log-rail-inner')?.querySelector<HTMLElement>('.log-requests') ?? null
        await remove()
      }
      setAction(null)
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : ''
      setError(message.trim() || (renaming ? 'Couldn’t rename this chat.' : 'Couldn’t delete this chat.'))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return <>
    <ContextMenu.Root>
      <DropdownMenu.Root open={menuOpen} onOpenChange={setMenuOpen}>
        <ContextMenu.Trigger asChild>
          <div className="chat-row" data-current={selected}>
            <a ref={link} draggable={false} href={href} title={title} aria-current={selected ? 'page' : undefined}
              onKeyDown={event => {
                if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
                  event.preventDefault()
                  setMenuOpen(true)
                }
              }}><MessageCircle aria-hidden/><span>{title}</span></a>
            <DropdownMenu.Trigger asChild>
              <Button ref={more} type="button" variant="ghost" size="icon-sm" className="chat-more"
                title="Chat options" aria-label={'Options for ' + title}><Ellipsis aria-hidden/></Button>
            </DropdownMenu.Trigger>
          </div>
        </ContextMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" collisionPadding={7} sideOffset={4}
            className="chat-row-menu" onCloseAutoFocus={closeMenu}>
            {commands(false)}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <ContextMenu.Portal>
        <ContextMenu.Content aria-label={'Options for ' + title} collisionPadding={7}
          className="chat-row-menu" onCloseAutoFocus={closeMenu}>
          {commands(true)}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
    {action && <Dialog open onOpenChange={open => { if (!open) dismiss() }}>
      <DialogContent className="chat-row-dialog" showCloseButton={false}
        role={renaming ? 'dialog' : 'alertdialog'}
        onOpenAutoFocus={event => {
          event.preventDefault()
          if (renaming) { input.current?.focus(); input.current?.select() }
          else cancel.current?.focus()
        }}
        onCloseAutoFocus={event => {
          event.preventDefault()
          opening.current = false
          const target = focusBack.current?.isConnected ? focusBack.current : fallback.current
          target?.focus({preventScroll:true})
        }}
        onEscapeKeyDown={event => { if (saving.current) event.preventDefault() }}
        onInteractOutside={event => { if (saving.current) event.preventDefault() }}>
        <DialogTitle>{renaming ? 'Rename' : 'Delete chat?'}</DialogTitle>
        <DialogDescription className={renaming ? 'sr-only' : undefined}>
          {renaming ? 'Enter a name of up to 100 characters.' :
            <>This permanently deletes “{title}” and its history. You can’t undo this or reverse actions already taken.</>}
        </DialogDescription>
        <form onSubmit={submit} aria-busy={busy}>
          {renaming && <div className="chat-name">
            <label htmlFor={field}>Chat name</label><span>{draft.length} / {LIMIT}</span>
            <Input ref={input} id={field} autoComplete="off" maxLength={LIMIT} required readOnly={busy}
              value={draft} onChange={e => {setDraft(e.target.value); setError('')}}
              aria-invalid={!!error} aria-describedby={error ? field + '-error' : undefined}/>
          </div>}
          {error && <p className="chat-row-error" role="alert" id={field + '-error'}>{error}</p>}
          <div className="chat-row-actions">
            <Button ref={cancel} type="button" variant="ghost" size="sm" disabled={busy} onClick={dismiss}>Cancel</Button>
            <Button type="submit" variant={renaming ? 'default' : 'destructive'} size="sm" disabled={!canSave}>
              {renaming ? (busy ? 'Saving…' : 'Save') : (busy ? 'Deleting…' : 'Delete')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>}
  </>
}
