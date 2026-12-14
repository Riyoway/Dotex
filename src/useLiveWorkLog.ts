import { useEffect, useRef, useState } from 'react'
import { states, workLog, type Work } from './work-log.ts'

type Snapshot = { ordered:Work[]; connection:'loading'|'ready'|'stale' }
const dateOnly = /^\d{4}-\d{2}-\d{2}$/
const validText = (v:unknown):v is string => typeof v === 'string' && !!v.trim()
const record = (v:unknown):v is Record<string,unknown> => v !== null && typeof v === 'object'

function validEntry(v:unknown):v is Work {
  return record(v) && validText(v.id) && /^[a-z0-9][a-z0-9-]{0,64}$/.test(v.id) &&
    validText(v.title) && validText(v.area) && validText(v.status) && Object.hasOwn(states,v.status) &&
    validText(v.updated) && dateOnly.test(v.updated) && validText(v.summary) &&
    (v.updated_at === undefined || (validText(v.updated_at) && Number.isFinite(Date.parse(v.updated_at)))) &&
    (v.next === undefined || typeof v.next === 'string') &&
    Array.isArray(v.milestones) && v.milestones.every(step => record(step) &&
      validText(step.date) && dateOnly.test(step.date) && validText(step.text)) &&
    (v.links === undefined || (Array.isArray(v.links) && v.links.every(link => {
      if (!record(link) || !validText(link.label) || !validText(link.url)) return false
      try {
        const url = new URL(link.url)
        return url.protocol === 'https:' && !url.username && !url.password
      } catch { return false }
    })))
}

// The offline records are immutable. A live item replaces the entire matching
// record, so a removed "next step" or link doesn't reappear after completion.
export function mergeWorkLog(base:Work[], incoming:Work[]) {
  const items = new Map(base.map(item => [item.id,item]))
  for (const item of incoming) items.set(item.id,item)
  return [...items.values()].sort((a,b) =>
    Number(a.status === 'done') - Number(b.status === 'done') ||
    b.updated.localeCompare(a.updated) ||
    (b.updated_at ?? '').localeCompare(a.updated_at ?? ''))
}

const initial:Snapshot = {ordered:mergeWorkLog(workLog,[]),connection:'loading'}
export function watchWorkLog(publish:(state:Snapshot)=>void) {
  let latest = initial
  let digest = JSON.stringify(latest.ordered)
  let pending:AbortController|undefined
  let stopped = false
  function cancel() {
    pending?.abort()
    pending = undefined
  }
  async function refresh() {
    cancel()
    if (stopped || document.visibilityState === 'hidden') return
    const request = pending = new AbortController()
    const timeout = window.setTimeout(() => request.abort(),20_000)
    try {
      const response = await fetch('/api/work-log',{
        credentials:'same-origin', cache:'no-store', signal:request.signal
      })
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw Error()
      const data:unknown = await response.json()
      if (request !== pending) return
      if (!record(data) || !Array.isArray(data.entries) || !data.entries.every(validEntry)) throw Error()
      const ordered = mergeWorkLog(workLog,data.entries)
      const next = JSON.stringify(ordered)
      if (next === digest && latest.connection === 'ready') return
      latest = {ordered:next === digest ? latest.ordered : ordered,connection:'ready'}
      digest = next
      publish(latest)
    } catch {
      // Keep the last valid timeline, including live-only items, while offline.
      if (pending === request && latest.connection !== 'stale') {
        latest = {...latest,connection:'stale'}
        publish(latest)
      }
    } finally {
      window.clearTimeout(timeout)
      if (request === pending) pending = undefined
    }
  }
  void refresh()
  const interval = window.setInterval(refresh,30_000)
  document.addEventListener('visibilitychange',refresh)
  window.addEventListener('online',refresh)
  return {
    refresh,
    stop() {
      stopped = true
      cancel()
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange',refresh)
      window.removeEventListener('online',refresh)
    }
  }
}

export function useLiveWorkLog() {
  const [snapshot,setSnapshot] = useState(initial)
  const watcher = useRef<ReturnType<typeof watchWorkLog>|null>(null)
  useEffect(() => {
    const service = watchWorkLog(setSnapshot)
    watcher.current = service
    return () => { service.stop();watcher.current = null }
  },[])
  return {...snapshot, refreshWork:() => { void watcher.current?.refresh() }}
}
