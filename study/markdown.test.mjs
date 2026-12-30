import {test} from 'node:test'
import assert from 'node:assert/strict'
import {prepareBody,clearMarkdown} from './markdown.mjs'
import {contentKind} from './card-content.mjs'
import {looksLikeDemo} from './demo.mjs'

test('notes, images and demos share the same body and optional source',()=>{
  const note={body:'**词条**',source:{doc:'1'}}
  assert.equal(contentKind(note),'note')
  assert.equal(contentKind({...note,image:{id:'1'}}),'image')
  assert.equal(contentKind({...note,demoHtml:'<html></html>'}),'demo')
  assert.ok(!looksLikeDemo('~~~html\n<p>example</p>\n~~~'))
  assert.ok(!looksLikeDemo('```html\n<html></html>\n```\n说明'))
  assert.ok(looksLikeDemo('```html\n<html></html>\n```'))
})
test('Markdown cache separates original PDF text, literal code, math and prose',()=>{
  const raw='**a**\n\n`$skip$` $x_1$\n\n~~~python\nprint("$skip$")\n~~~'
  const a=prepareBody(raw)
  assert.equal(a.math.length,1)
  assert.equal(a.math[0].tex,'x_1')
  assert.equal(a,prepareBody(raw))
  assert.equal(prepareBody(raw,true).tokens,undefined)
  assert.equal(prepareBody('普通文字').tokens,undefined)
  clearMarkdown()
  assert.notEqual(a,prepareBody(raw))
  assert.equal(prepareBody('a | b\n---|---\na | $|x|$').tokens[0].type,'table')
})
test('task offsets preserve original line endings, TeX, emoji and nested lists',()=>{
  const source='**笔记** $T^2$ 📝\r\n\r\n- [ ] 读\r\n  - [X] 写\r\n\r\n> - [x] 想'
  const plan=prepareBody(source)
  assert.deepEqual([...plan.tasks.values()].map(i=>source.slice(i-1,i+2)),['[ ]','[X]','[x]'])
  assert.equal(prepareBody('~~~\n- [ ] code\n~~~\n\n- [ ] real').tasks.size,0)
})
test('excessive table padding falls back to original source',()=>{
  const raw='| a '.repeat(230)+'|\n'+'| --- '.repeat(230)+'|\n'+'| b |\n'.repeat(200)
  const plan=prepareBody(raw)
  assert.equal(plan.tokens,undefined)
  assert.equal(plan.source,raw)
})
