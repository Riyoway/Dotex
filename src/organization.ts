export type Project = { id:string; title:string; pinned:boolean; position:number|null }
export type Thread = Project & { project_id:string|null; updated_at:string }
export type Row = (Project & {kind:'project'}) | (Thread & {kind:'thread'})
export type LayoutPatch = {id:string; kind:Row['kind']; position:number; pinned?:boolean; project_id?:string|null}
export type DirectoryChange = {project:Project} | {thread:Thread} | {patches:LayoutPatch[]}
export type Target = { group:string; anchor?:string; side?:'before'|'after' }

export const keyOf = (row: Row) => row.kind + ':' + row.id
export function groupOf(row: Row): string {
  if (row.pinned) return 'pinned'
  return row.kind === 'project' ? 'projects' : (row.project_id ?? 'chats')
}
export function rowsFor(threads: Thread[], projects: Project[]): Row[] {
  const rows: Row[] = [
    ...threads.map(t => ({...t,kind:'thread' as const})),
    ...projects.map(p => ({...p,kind:'project' as const}))
  ]
  // Stable ties preserve the server's newest-first default for unsorted items.
  return rows.sort((a,b) => (a.position ?? Infinity) - (b.position ?? Infinity))
}
export function canPlace(row: Row, group: string) {
  return group === 'pinned' || (row.kind === 'project' ? group === 'projects' : group !== 'projects')
}
export function homeOf(row: Row) {
  return row.kind === 'project' ? 'projects' : row.project_id ?? 'chats'
}

// Move one visible row. Pinned items keep their original folder so unpinning
// restores membership. A folder drop explicitly changes membership and unpins.
export function planMove(rows: Row[], source: Row, target: Target): LayoutPatch[] {
  const {group,anchor,side} = target
  if (!canPlace(source,group) || anchor === keyOf(source)) return []
  if (!['pinned','projects','chats'].includes(group) &&
    !rows.some(r => r.kind === 'project' && r.id === group)) return []
  const before = rows.filter(r => groupOf(r) === group)
  const result = before.filter(r => keyOf(r) !== keyOf(source))
  let index = result.length
  if (anchor) {
    index = result.findIndex(r => keyOf(r) === anchor)
    if (index < 0) return []
    if (side === 'after') index++
  }
  result.splice(index,0,source)
  if (before.length === result.length && before.every((r,i) => keyOf(r) === keyOf(result[i]))) return []
  function patch(item: Row, position:number): LayoutPatch {
    const edit:LayoutPatch = {id:item.id,kind:item.kind,position}
    if (item === source) {
      edit.pinned = group === 'pinned'
      if (source.kind === 'thread' && group !== 'pinned') edit.project_id = group === 'chats' ? null : group
    }
    return edit
  }
  // Leave wide integer gaps for subsequent insertions. The entire change is
  // sent as one transaction. Most drags update just one item.
  const step = 1024
  const previous = index === 0 ? 0 : result[index-1].position
  const next = result[index+1]?.position
  if (previous != null) {
    const rank = next == null ? previous + step : Math.floor((previous + next) / 2)
    if (Number.isSafeInteger(rank) && rank > previous && (next == null || rank < next)) return [patch(source,rank)]
  }
  // First manual sort, tied positions or exhausted gap. Only normalize rows
  // in the destination list, never unrelated folders or other pinned items.
  if (result.length > 100) throw new Error('This section has too many unsorted items. Move a smaller group first.')
  return result.flatMap((row,i) => {
    const position = (i + 1) * step
    return row === source || row.position !== position ? [patch(row,position)] : []
  })
}

export function updateRows<T extends Project>(before:T[],kind:Row['kind'],patches:LayoutPatch[]):T[] {
  const changes = new Map(patches.filter(p => p.kind === kind).map(p => [p.id,p]))
  return before.map(item => {
    const edit = changes.get(item.id)
    if (!edit) return item
    const {kind: _kind, ...layout} = edit
    return {...item,...layout}
  })
}
