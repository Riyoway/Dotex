import test from 'node:test'
import assert from 'node:assert/strict'
import { blocks, inline, safeLink } from '../src/transcript-format.ts'

test('renders the transcript’s paragraphs, headings, lists and code blocks in order',()=>{
  const view=blocks('Intro\n\n## Findings\n- First\n- Second\n\n2. Build\n3. Test\n\n```ts\nconst x = 1\n```\nAfter')
  assert.deepEqual(view.map(b=>b.kind),['paragraph','heading','bullet','ordered','fence','paragraph'])
  assert.equal(view[3].start,2)
  assert.deepEqual(view[4],{kind:'fence',language:'ts',lines:['const x = 1']})
})
test('turns only plain HTTP links into navigation and leaves HTML as text',()=>{
  assert.equal(safeLink('javascript:alert(1)'),undefined)
  assert.equal(safeLink('data:text/html,test'),undefined)
  assert.equal(safeLink('https://name:pw@example.com'),undefined)
  assert.deepEqual(inline('<script>alert(1)</script>'),[{kind:'text',text:'<script>alert(1)</script>'}])
  assert.equal(inline('[Run](javascript:alert(1))').some(t=>t.kind==='link'),false)
  assert.deepEqual(inline('**Read** [docs](https://example.com), `npm test`').map(t=>t.kind),['strong','text','link','text','code'])
})
