import {test} from 'node:test'
import assert from 'node:assert/strict'
import {layoutNotes,planMove,planAlignment} from './note-layout.mjs'

function note(id,x,y,h,up=null){
  const node={id,originX:x,originY:y,h,w:244,kids:[],up}
  if(up)up.kids.push(node)
  return node
}
test('align unequal root edges, never select implicit parents, preserve other trees and skip no-ops',()=>{
  const a=note('a',-20,0,48),b=note('b',850,230,90),other=note('c',1800,0,127)
  const child=note('child',0,0,60,a),unselected=note('otherChild',0,0,50,other)
  b.w=300
  const nodes=[a,b,other,child,unselected],closed=new Set()
  layoutNotes(nodes,closed)
  const mixed=[a,b,child,unselected]
  assert.equal(planAlignment(nodes,closed,[child,unselected,b],'alignRight'),null)
  for(const [side,coords] of Object.entries({
    Left:[[-20,0],[-20,230]],Right:[[906,0],[850,230]],
    Up:[[-20,0],[850,0]],Down:[[-20,272],[850,230]]
  })){
    const action=planAlignment(nodes,closed,mixed,'align'+side)
    assert.deepEqual([action,...action.group].map(p=>[p.x,p.y]),coords)
    assert.deepEqual([action.id,action.group[0].id],['a','b'])
    assert.deepEqual(action.keep,[])
  }
  b.originX=-20
  layoutNotes(nodes,closed)
  assert.equal(planAlignment(nodes,closed,mixed,'alignLeft'),null)
})
test('left then up closes every gap without turning the column into a row',()=>{
  const a=note('a',0,0,60),b=note('b',310,200,80),c=note('c',-50,400,40)
  const nodes=[b,c,a],closed=new Set()
  layoutNotes(nodes,closed)
  for(const side of ['Left','Up']){
    const action=planAlignment(nodes,closed,nodes,'align'+side)
    for(const p of [action,...action.group]){
      Object.assign(nodes.find(n=>n.id===p.id),{originX:p.x,originY:p.y,layer:1})
    }
    layoutNotes(nodes,closed)
    assert.equal(planAlignment(nodes,closed,nodes,'align'+side),null)
    assert.deepEqual([a.x,b.x,c.x],[-50,-50,-50])
    assert.deepEqual([a.y,b.y,c.y],side==='Left'?[0,200,400]:[0,60,140])
  }
})
test('packing right and down stops at the near edge and preserves the other coordinate',()=>{
  const a=note('a',0,0,60),b=note('b',500,12,90),c=note('c',20,300,70)
  const nodes=[a,b,c],closed=new Set()
  layoutNotes(nodes,closed)
  const right=planAlignment(nodes,closed,[a,b],'alignRight')
  assert.deepEqual([right.x,right.y],[b.x-a.w,0])
  const down=planAlignment(nodes,closed,[a,c],'alignDown')
  assert.deepEqual([down.x,down.y],[0,c.y-a.h])
})
test('unselected visible cards block a slide, folded descendants do not',()=>{
  const a=note('a',0,0,60),b=note('b',820,0,60),child=note('child',0,0,44,a)
  const anchor=note('anchor',-80,200,60)
  const nodes=[a,b,child,anchor],closed=new Set()
  const slide=()=>planAlignment(nodes,closed,[anchor,b],'alignLeft').group[0]
  layoutNotes(nodes,closed)
  assert.deepEqual(slide(),{id:'b',x:child.x+child.w,y:0})
  closed.add('a')
  layoutNotes(nodes,closed)
  assert.deepEqual(slide(),{id:'b',x:a.w,y:0})
})
test('independent roots use world coordinates, make room for large edits, and recover after folding',()=>{
  const a=note('a',-120,-20,50)
  const b=note('b',200,120,45)
  const c=note('c',-540,-20,100)
  const child=note('a1',0,0,57,a)
  const list=[a,b,c,child]
  const first=layoutNotes(list,new Set())
  assert.deepEqual([a.x,a.y,b.y,c.y],[-120,-20,120,-20])
  assert.equal(first.bounds.left,-540)
  child.h=460
  layoutNotes(list,new Set())
  assert.equal(a.y,-20)
  assert.ok(b.y>=child.y+child.h+24)
  const folded=layoutNotes(list,new Set(['a']))
  assert.equal(folded.visible.length,3)
  assert.equal(b.y,120)
  assert.deepEqual(layoutNotes([],new Set()).visible,[])
})
test('multiple roots at the same point stack and can be repeatedly laid out without drift',()=>{
  const list=Array.from({length:15},(_,i)=>note(String(i),7,-9,i*10+10))
  for(let pass=0;pass<3;pass++){
    layoutNotes(list,new Set())
    assert.equal(list[0].y,-9)
    for(let i=1;i<list.length;i++)assert.equal(list[i].y,list[i-1].y+list[i-1].h+24)
  }
})
test('a pasted picture can use free space inside a tall tree and avoid a real card',()=>{
  const root=note('root',0,0,52)
  const list=[root,...Array.from({length:10},(_,i)=>note(String(i),0,0,160,root))]
  const photo=note('image',0,140,110)
  photo.image={width:200,height:110}
  list.push(photo)
  layoutNotes(list,new Set())
  assert.equal(photo.y,140)
  photo.originY=0
  layoutNotes(list,new Set())
  assert.equal(photo.y,76)
})
test('a manual drop permits overlap, preserves adjacent trees and moves all visible levels by the same amount',()=>{
  const root=note('a',0,0,52)
  const child=note('b',0,0,60,root)
  const grandchild=note('c',0,0,42,child)
  const other=note('d',0,0,61)
  const third=note('e',85,340,110)
  const nodes=[root,child,grandchild,other,third]
  const closed=new Set()
  layoutNotes(nodes,closed)
  const before=nodes.map(n=>[n.x,n.y])
  const move=planMove(nodes,closed,root,38,other.y-10)
  assert.deepEqual(nodes.map(n=>[n.x,n.y]),before)
  assert.deepEqual(move.keep,[{id:'d',x:other.x,y:other.y}])
  Object.assign(root,{originX:move.x,originY:move.y,layer:2})
  Object.assign(other,{originY:other.y,layer:1})
  layoutNotes(nodes,closed)
  for(const [i,n] of nodes.entries()){
    const offset=i<3?[38,move.y]:[0,0]
    assert.deepEqual([n.x-before[i][0],n.y-before[i][1]],offset)
  }
  assert.ok(root.y+root.h>other.y)
  closed.add(root.id)
  assert.equal(layoutNotes(nodes,closed).visible.length,3)
  closed.clear()
  layoutNotes(nodes,closed)
  assert.deepEqual([grandchild.x,grandchild.y],[before[2][0]+38,before[2][1]+move.y])
})
