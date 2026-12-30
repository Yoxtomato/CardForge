import {test} from 'node:test'
import assert from 'node:assert/strict'
import {layoutNotes,planMove} from './note-layout.mjs'

function note(id,x,y,h,up=null){
  const node={id,originX:x,originY:y,h,w:244,kids:[],up}
  if(up)up.kids.push(node)
  return node
}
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
