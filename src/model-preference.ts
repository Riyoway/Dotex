export const models = {'gpt-6.2-sol':'Sol 6.2','gpt-6.3-astra':'Astra 6.3'} as const
export type Model = keyof typeof models
export const effortLabels = {low:'Low',medium:'Medium',high:'High',xhigh:'Extra High',max:'Max',ultra:'Ultra',persistent:'Persistent'} as const
export type Effort = keyof typeof effortLabels
export type Preference = {requested_model:Model|null;requested_effort:Effort|null}
export const automatic:Preference = {requested_model:null,requested_effort:null}
export const preferenceKey = 'dotex.model-and-effort.v1'

export function parsePreference(value:unknown):Preference|null {
  if (!value || typeof value !== 'object') return null
  const {requested_model:model, requested_effort:effort} = value as Record<string,unknown>
  if (model === null && effort === null) return automatic
  if (typeof model !== 'string' || !Object.hasOwn(models,model) ||
    typeof effort !== 'string' || !Object.hasOwn(effortLabels,effort) ||
    (model === 'gpt-6.2-sol' && effort === 'persistent')) return null
  return {requested_model:model as Model,requested_effort:effort as Effort}
}

export function readPreference(store:Pick<Storage,'getItem'>):Preference|null {
  try { return parsePreference(JSON.parse(store.getItem(preferenceKey) ?? 'null')) } catch { return null }
}

export function composerPreference(override:Preference|undefined, latestTurn:unknown,
  lastChoice:Preference|null, lastSent:Preference|null):Preference {
  return override ?? parsePreference(latestTurn) ?? lastChoice ?? lastSent ?? automatic
}
