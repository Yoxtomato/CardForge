import {test} from 'node:test'
import assert from 'node:assert/strict'
import {renderToString} from 'katex'
import {splitMath,mathOptions,displayText} from './formula.mjs'

function math(source){
  const parts=splitMath(source)
  assert.equal(parts.map(p=>p.raw??p.text).join(''),source)
  return parts.filter(p=>p.tex)
}
function render(tex,block=false){
  return renderToString(tex,mathOptions({tex,block}))
}

test('four delimiters preserve source, multi-line matrix and adjacent prose',()=>{
  const source='令 $a=1$ 或 \\(b^2\\)。\n$$\n\\frac{a}{b}\n$$\n\\[\\begin{pmatrix}1 & 2\\\\3 & 4\\end{pmatrix}\\] 完成'
  const parts=math(source)
  assert.deepEqual(parts.map(p=>p.block),[false,false,true,true])
  assert.equal(parts[2].tex,'\\frac{a}{b}')
  for(const {tex,block} of parts)assert.match(render(tex,block),/class="katex"/)
})

test('escaped dollars, windows paths, currency and incomplete expressions stay readable',()=>{
  for(const source of ['合计 $8，折后 $5','5 $ 至 10 $','\\$x\\$','C:\\Users\\abc','未完成 $x','$$','\\[未完成','\\\\(保留\\\\)'])
    assert.equal(math(source).length,0,source)
  assert.equal(displayText('\\$x\\$ \\\\$'),'$x$ \\\\$')
  assert.deepEqual(math('$5 和 $10，变量 $x$').map(p=>p.tex),['x'])
  assert.deepEqual(math('未完成 $a\n$x$，\\[未闭合\n\\(y\\)').map(p=>p.tex),['x','y'])
  assert.equal(math('$\\text{\\$5}$')[0].tex,'\\text{\\$5}')
})

test('malformed input, isolated macros and normal Chinese text in formulas',()=>{
  assert.throws(()=>render('\\frac{1}'))
  assert.match(render('\\text{时间}\\cdot t'),/时间/)
  assert.match(render('\\gdef\\demo{123}\\demo'),/123/)
  assert.throws(()=>render('\\demo'))
  assert.match(render('x^2'),/msup/)
})

test('card formula options disallow HTML, links and external images and limit expansion',()=>{
  for(const source of ['\\href{https://example.com}{x}','\\includegraphics{file.png}','\\htmlStyle{color:red}{a}']){
    assert.throws(()=>render(source),/不能使用/)
  }
  assert.throws(()=>render('\\def\\loop{\\loop}\\loop'))
  assert.throws(()=>render('x'.repeat(4097)),/4096/)
  assert.match(render('a+b'),/katex-html/)
})
