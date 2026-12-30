import test from 'node:test'
import assert from 'node:assert/strict'
import {dragTargets,dropCandidate,dropAction,selectionDrop} from './branch-drop.mjs'

function scene(){
  const visible=[]
  function add(id,x,y,up,layer=0){
    const n={id,x,y,up,w:180,h:80,parent:up?.id??null,layer,kids:[],order:up?.kids.length??0}
    n.treeRoot=up?.treeRoot??n
    if(up)up.kids.push(n)
    visible.push(n)
    return n
  }
  const root=add('r',0,100)
  const a=add('a',240,0,root), child=add('d',480,0,a)
  const b=add('b',240,96,root), c=add('c',240,192,root)
  const other=add('z',0,350), leaf=add('f',240,350,other)
  function grab(node,grouped=false){
    return {node,grouped,...dragTargets(visible,new Set(grouped?[root,other]:[node]))}
  }
  return {root,a,b,c,child,other,leaf,grab,add}
}

test('same-level insertion uses the final index after removing the dragged subtree',()=>{
  const {grab,a,b,c,leaf}=scene()
  for(const zoom of [.09,.65,1,3.6]){
    const above=dropCandidate(grab(c),280,a.y+2,zoom)
    assert.deepEqual(dropAction(c,above),{type:'reparent',id:'c',parentId:'r',index:0})
    const below=dropCandidate(grab(a),290,c.y+c.h-1,zoom)
    assert.deepEqual(dropAction(a,below),{type:'reparent',id:'a',parentId:'r',index:2})
    assert.equal(dropCandidate(grab(a),300,b.y+1,zoom).kind,'stay')
    const across=dropCandidate(grab(a),320,leaf.y+leaf.h-1,zoom)
    assert.equal(across.parentId,'z')
    assert.equal(across.index,1)
    assert.equal(dropCandidate(grab(a),320,b.y+40,zoom).kind,'child')
  }
})
test('branch membership, overlapping targets, free placement and cycle guards',()=>{
  const {grab,add,a,b,child,root}=scene()
  const m=grab(a)
  assert.deepEqual([...m.moving],[a,child])
  assert.equal(dropCandidate(m,300,40,1).kind,'stay')
  assert.equal(dropCandidate(m,490,20,1).kind,'invalid')
  assert.equal(dropCandidate(grab(root),500,45,1).kind,'invalid')
  assert.equal(dropCandidate(grab(root,true),300,40,1).kind,'free')
  assert.equal(dropCandidate(m,300,b.y+35,1,true).kind,'detach')
  assert.deepEqual(dropAction(a,dropCandidate(m,900,350,1),-11,89),
    {type:'reparent',id:'a',parentId:null,x:-11,y:89})
  const front=add('front',240,96,null,8)
  assert.equal(dropCandidate(grab(a),300,130,1).target,front)
  assert.equal(dropCandidate(grab(root),300,130,1,true).kind,'free')
})

test('box selection resolves only topmost hits, without their ancestors or siblings',()=>{
  const {root,a,b,c,child,other,leaf}=scene()
  const visible=[root,a,child,b,c,other,leaf]
  const drag={node:a,...dragTargets(visible,new Set([a,child,c]))}
  assert.deepEqual([...drag.roots],[a,c])
  assert.deepEqual([...drag.moving],[a,child,c])
  assert.equal(dropCandidate(drag,490,20,1).kind,'invalid')
  const blank=dropCandidate(drag,990,490,1)
  assert.equal(blank.kind,'detach')
  assert.deepEqual(selectionDrop(drag.roots,blank,60,20),{type:'moveSelection',operations:[
    {type:'reparent',id:'a',parentId:null,x:300,y:20},
    {type:'reparent',id:'c',parentId:null,x:300,y:212}
  ]})
})

test('multiple siblings retain their relative order on either side of the target',()=>{
  const {a,b,c,other}=scene()
  const roots=new Set([a,c])
  assert.deepEqual(selectionDrop(roots,{kind:'before',target:b}).operations,
    [{type:'reparent',id:'c',parentId:'r',index:1}])
  assert.deepEqual(selectionDrop(roots,{kind:'after',target:b}).operations,
    [{type:'reparent',id:'a',parentId:'r',index:1}])
  assert.equal(selectionDrop(new Set([b,c]),{kind:'after',target:a}),null)
  assert.deepEqual(selectionDrop(roots,{kind:'child',target:other}).operations,[
    {type:'reparent',id:'a',parentId:'z',index:1},
    {type:'reparent',id:'c',parentId:'z',index:2}
  ])
})
