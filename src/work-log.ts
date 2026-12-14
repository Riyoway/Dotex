export const states = { active: 'In progress', waiting: 'Review', done: 'Done' } as const

// Display the app's categories in English. Keep the original records intact.
const categories: Record<string,string> = { 'プロダクト':'Products', '作業デスク':'Dotex' }
export const areaName = (area: string) => Object.hasOwn(categories,area) ? categories[area] : area
export type WorkStatus = keyof typeof states
export type Work = {
  id: string; title: string; area: string; status: WorkStatus; updated: string; updated_at?: string; summary: string;
  next?: string; milestones: { date: string; text: string }[];
  links?: { label: string; url: string }[]
}
export const workLog: Work[] = []
