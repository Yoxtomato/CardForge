import {test} from 'node:test'
import assert from 'node:assert/strict'
import {automaticWidth as width,imagePreview,groupWidths} from './card-width.mjs'

test('uniform widths use actual canvas sizes with one minimum across a mixed selection',()=>{
  const cards=[{w:154},{w:463},{w:821}]
  assert.deepEqual(groupWidths(cards),{widthWidest:821,widthDefault:360,widthNarrowest:154})
  assert.equal(groupWidths([...cards,{w:452,demoHtml:'<p>test</p>'}]).widthNarrowest,320)
})

test('short headings, paragraphs and equations have separate width limits',()=>{
  assert.equal(width({heading:103}),140)
  assert.equal(width({heading:470}),240)
  assert.equal(width({heading:103,text:120}),244)
  assert.ok(width({text:920})>244 && width({text:920})<360)
  assert.ok(width({text:1900})>=360)
  assert.equal(width({text:5800}),480)
  assert.equal(width({text:100,formula:583.2}),584)
  assert.equal(width({formula:10000}),800)
})
test('preview keeps aspect and never enlarges a small source, including mixed cards',()=>{
  assert.deepEqual(imagePreview(80,20),{w:80,h:20,cardWidth:160,cardHeight:56})
  assert.deepEqual(imagePreview(3840,2160),{w:624,h:351,cardWidth:640,cardHeight:367})
  assert.deepEqual(imagePreview(800,1600),{w:240,h:480,cardWidth:256,cardHeight:496})
  assert.equal(width({picture:640,formula:387,text:1340}),640)
  assert.equal(width({picture:160,formula:680}),680)
  assert.equal(width({demo:true,formula:500}),500)
})
