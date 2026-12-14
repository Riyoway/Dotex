import { test } from 'node:test'
import assert from 'node:assert/strict'
import { automatic, composerPreference, parsePreference, preferenceKey, readPreference } from '../src/model-preference.ts'

const astra={requested_model:'gpt-6.3-astra',requested_effort:'persistent'}
const sol={requested_model:'gpt-6.2-sol',requested_effort:'max'}

test('New chats reuse the most recent choice, with last sent preference only as a fallback',()=>{
  assert.deepEqual(composerPreference(undefined,undefined,astra,sol),astra)
  assert.deepEqual(composerPreference(undefined,undefined,null,astra),astra)
  assert.deepEqual(composerPreference(undefined,undefined,automatic,astra),automatic)
  assert.deepEqual(composerPreference(undefined,undefined,null,null),automatic)
})
test('Existing chats retain their own setting, even when it is Default',()=>{
  assert.deepEqual(composerPreference(undefined,sol,astra,null),sol)
  assert.deepEqual(composerPreference(undefined,automatic,astra,null),automatic)
  assert.deepEqual(composerPreference(astra,sol,null,null),astra)
})
test('The browser can reload a valid pair, but cannot load unsupported model or effort',()=>{
  assert.deepEqual(readPreference({getItem:k=>{assert.equal(k,preferenceKey);return JSON.stringify(astra)}}),astra)
  assert.deepEqual(readPreference({getItem:()=>JSON.stringify(automatic)}),automatic)
  assert.equal(parsePreference({...sol,requested_effort:'persistent'}),null)
  assert.equal(parsePreference({requested_model:null,requested_effort:'high'}),null)
  assert.equal(readPreference({getItem:()=>'{bad'}),null)
  assert.equal(readPreference({getItem:()=>{throw Error('storage blocked')}}),null)
})
