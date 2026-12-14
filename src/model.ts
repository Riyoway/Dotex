export const STORAGE = 'dots-desk:topics:1'
export const states = { todo: '未着手', active: '進行中', done: '完了' } as const
export const icons = ['inbox', 'folder', 'hash', 'code', 'book', 'bulb', 'music', 'calendar'] as const
export type TopicIcon = typeof icons[number]
export type Status = keyof typeof states
export type Filter = Status | 'all'
export type Task = { id: string; title: string; detail: string; status: Status }
export type Topic = {
  id: string; title: string; icon: TopicIcon; link: string; draft: string; notes: string; tasks: Task[]
}
export type Data = { version: 1; selected: string; topics: Topic[] }
export type Panel = 'tasks' | 'draft' | 'notes'
export const uid = () => crypto.randomUUID()
export const makeTopic = (title: string, link = '', icon: TopicIcon = 'folder'): Topic => ({
  id: uid(), title, icon, link, notes: '', draft: '', tasks: []
})
export function initial(): Data {
  const first = makeTopic('インボックス', '', 'inbox')
  return { version: 1, selected: first.id, topics: [first] }
}

// This validates the shape of an address, not the existence or access rights of a conversation.
// These links are never fetched, used as API endpoints or augmented with draft text.
export function conversation(value: string): string | null {
  const raw = value.trim()
  if (!raw) return ''
  if (!/^https:\/\//i.test(raw) || /[\s\\\u0000-\u001F]/.test(raw) || raw.length > 4096) return null
  try {
    const u = new URL(raw)
    if (u.username || u.password || u.port || u.protocol !== 'https:') return null
    const path = u.pathname.replace(/\/+$/, '')
    const basic = /^\/(c|share)\/[a-z0-9_-]+$/i
    const project = /^\/g\/[a-z0-9_-]+(?:\/(?:project|c\/[a-z0-9_-]+))?$/i
    const work = /^\/(?:dots?|work|tasks?|codex)(?:\/[a-z0-9_~.-]+)*$/i
    if (['chatgpt.com','chat.openai.com'].includes(u.hostname)) {
      if (!basic.test(path) && !project.test(path) && !work.test(path)) return null
    } else if (u.hostname === 'work.chatgpt.com') {
      if (!basic.test(path) && !work.test(path) && !/^\/(?:threads?|rooms?|chats?|t)\/[a-z0-9_~.-]+$/i.test(path)) return null
    } else return null
    for (const k of u.searchParams.keys()) {
      if (/^(?:q|query|prompt|message|input|send|redirect.*|return.*|next|url|callback.*|auth.*|.*token|code|key|password|secret)$/i.test(k)) return null
    }
    if (u.hash && !/^#[a-z0-9_~.-]+$/i.test(u.hash)) return null
    return u.href
  } catch { return null }
}

export function service(link: string) {
  const { pathname, hostname } = new URL(link)
  if (/^\/dots?(?:\/|$)/i.test(pathname)) return 'Dot'
  if (hostname === 'work.chatgpt.com' || /^\/(work|tasks?|codex)(?:\/|$)/i.test(pathname)) return 'Work'
  return 'ChatGPT'
}

function isTask(t: Task): boolean {
  return t && typeof t.id === 'string' && !!t.id && typeof t.title === 'string' && !!t.title.trim()
    && typeof t.detail === 'string' && typeof t.status === 'string' && Object.hasOwn(states, t.status)
}
function isTopic(t: Topic): boolean {
  return t && [t.id,t.title,t.link,t.draft,t.notes].every(s => typeof s === 'string') && !!t.id && !!t.title.trim()
    && icons.includes(t.icon) && conversation(t.link) === t.link && Array.isArray(t.tasks) && t.tasks.every(isTask)
}
export function parse(raw: string): Data {
  const d = JSON.parse(raw)
  if (d?.version !== 1 || !Array.isArray(d.topics) || !d.topics.length ||
      !d.topics.every(isTopic) || !d.topics.some((t: Topic) => t.id === d.selected)) throw Error('invalid')
  const ids = d.topics.flatMap((topic: Topic) => [topic.id, ...topic.tasks.map(t => t.id)])
  if (new Set(ids).size !== ids.length) throw Error('duplicate id')
  return d
}

export type Saved = { data: Data; problem: null | 'unavailable' | 'invalid' | 'changed' | 'full'; raw: string | null }
export function loadData(): Saved {
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(STORAGE)
    return { data: raw == null ? initial() : parse(raw), problem: null, raw }
  } catch { return { data: initial(), problem: raw == null ? 'unavailable' : 'invalid', raw } }
}
// Don't silently overwrite an unreadable record or a change made in a second tab.
export function saveData(previous: Saved, data: Data): Saved {
  const pending = { ...previous, data }
  if (previous.problem && previous.problem !== 'full') return pending
  try {
    if (window.localStorage.getItem(STORAGE) !== previous.raw) return { ...pending, problem: 'changed' }
    const raw = JSON.stringify(data)
    window.localStorage.setItem(STORAGE, raw)
    return { data, raw, problem: null }
  } catch (error) {
    return { ...pending, problem: error instanceof DOMException && error.name === 'QuotaExceededError' ? 'full' : 'unavailable' }
  }
}
export function updateTopic(d: Data, topicId: string, change: Partial<Omit<Topic, 'id'>>): Data {
  return { ...d, topics: d.topics.map(t => t.id === topicId ? {...t,...change} : t) }
}
export function dropTopic(d: Data, id: string): Data {
  const topics = d.topics.filter(t => t.id !== id)
  return topics.length ? { ...d, selected: d.selected === id ? topics[0].id : d.selected, topics } : initial()
}
export function saveTask(d: Data, target: string, task: Task): Data {
  if (!d.topics.some(topic => topic.id === target)) return d
  return { ...d, topics: d.topics.map(topic => {
    const exists = topic.tasks.some(item => item.id === task.id)
    if (topic.id !== target) return exists ? { ...topic, tasks: topic.tasks.filter(item => item.id !== task.id) } : topic
    return { ...topic, tasks: exists ? topic.tasks.map(item => item.id === task.id ? task : item) : [...topic.tasks, task] }
  }) }
}
export function removeTask(d: Data, topic: Topic, id: string) {
  return updateTopic(d, topic.id, { tasks: topic.tasks.filter(item => item.id !== id) })
}
export function visibleTasks(topics: Topic[], filter: Filter) {
  return topics.flatMap(topic => topic.tasks.filter(task => filter === 'all' || task.status === filter)
    .map(task => ({topic, task})))
}
export const normalize = (s: string) => s.normalize('NFKC').trim().toLocaleLowerCase('ja')
export const includes = (text: string, query: string) => normalize(text).includes(normalize(query))
export function appendText(current: string, item: string) {
  return current ? current + (current.endsWith('\n') ? '' : '\n') + item : item
}
export function taskLine(item: Task) { return '・' + item.title + (item.detail ? '\n' + item.detail : '') }
export type Hit = { topic: Topic; panel: Panel; label: string; subtitle: string; task?: Task }
export function search(data: Data, query: string) {
  const results: Hit[] = []
  for (const topic of data.topics) {
    const {title, tasks, notes, draft} = topic
    if (includes(title,query)) results.push({topic,panel:'draft',label:title,subtitle:'話題'})
    if (!query.trim()) continue
    for (const t of tasks) {
      if (includes(t.title + ' ' + t.detail,query)) results.push({topic,panel:'tasks',label:t.title,subtitle:title + ' / ' + states[t.status],task:t})
    }
    for (const panel of ['draft','notes'] as const) {
      const text = panel === 'draft' ? draft : notes
      if (includes(text,query)) results.push({topic,panel,label:text.split('\n').find(s => includes(s,query)) || text,subtitle:title + ' / ' + (panel === 'draft' ? '依頼文' : 'メモ')})
    }
  }
  return results
}
