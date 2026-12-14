import { createContext, useContext, useEffect, useId, useState, type HTMLAttributes, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'

type Section = 'projects' | 'chats' | 'work'
const storageKey = 'dotex.sidebar.collapsed.v1'
const keys: Section[] = ['projects','chats','work']
const SidebarSections = createContext({closed: [] as Section[], toggle: (_key:Section) => {}, reveal: (_key:Section) => {}})

export function SidebarSectionsProvider({children}:{children:ReactNode}) {
  const [closed,setClosed] = useState<Section[]>(() => {
    try {
      const value:unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
      return Array.isArray(value) ? keys.filter(key => value.includes(key)) : []
    } catch { return [] }
  })
  useEffect(() => {
    try { localStorage.setItem(storageKey,JSON.stringify(closed)) } catch { /* session state still works */ }
  },[closed])
  return <SidebarSections.Provider value={{
    closed,
    toggle:key => setClosed(before => before.includes(key) ? before.filter(x => x !== key) : [...before,key]),
    reveal:key => setClosed(before => before.includes(key) ? before.filter(x => x !== key) : before)
  }}>{children}</SidebarSections.Provider>
}

export function useSidebarSections() { return useContext(SidebarSections) }

export function SidebarSection({section,title,actions,headingProps,children}:{
  section:Section; title:string; actions?:ReactNode; headingProps?:HTMLAttributes<HTMLDivElement> & Record<`data-${string}`,string|undefined>; children:ReactNode
}) {
  const id=useId()
  const {closed,toggle}=useSidebarSections()
  const open=!closed.includes(section)
  return <>
    <div className="org-heading" {...headingProps}>
      <h2><button type="button" className="org-section-toggle" aria-expanded={open}
        aria-controls={id} onClick={() => toggle(section)}>
        <ChevronRight aria-hidden/>{title}
      </button></h2>
      {actions}
    </div>
    <div id={id} className="org-section-content" hidden={!open}>{children}</div>
  </>
}
