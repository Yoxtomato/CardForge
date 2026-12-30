import {test} from 'node:test'
import assert from 'node:assert/strict'
import {defaults,combo,restoreBindings,matches,bindingError} from './shortcuts.mjs'

test('shortcut assignment checks conflicts and retains old preferences',()=>{
  assert.deepEqual(restoreBindings(),defaults)
  assert.equal(matches(defaults,{key:'Delete'},'delete'),true)
  assert.equal(matches(defaults,{key:'c',ctrlKey:true},'copy'),true)
  assert.equal(restoreBindings({edit:'Ctrl+C'}).edit,'Ctrl+C')
  assert.notEqual(restoreBindings({edit:'Ctrl+C'}).copy,'Ctrl+C')
  const legacy=restoreBindings({edit:'Ctrl+X',fit:'Ctrl+F'})
  assert.equal(legacy.edit,'Ctrl+X')
  assert.equal(legacy.fit,'Ctrl+F')
  assert.notEqual(legacy.cut,legacy.edit)
  assert.notEqual(legacy.find,legacy.fit)
  assert.match(bindingError(defaults,'edit','Ctrl+N'),/新建/)
  assert.ok(bindingError(defaults,'fit','Alt+F4'))
  assert.ok(bindingError(defaults,'edit','A'))
  assert.deepEqual(restoreBindings({edit:'Ctrl+N'}),defaults)
  const saved=restoreBindings({edit:'Ctrl+Shift+E'})
  assert.equal(matches(saved,{key:'E',shiftKey:true,ctrlKey:true},'edit'),true)
  assert.equal(matches(saved,{key:'F2'},'edit'),false)
  assert.deepEqual(restoreBindings(JSON.parse(JSON.stringify(saved))),saved)
})

test('batch width shortcuts support custom bindings without displacing legacy assignments',()=>{
  const ids=['widthWidest','widthDefault','widthNarrowest']
  const legacy={new:'Ctrl+Alt+1',edit:'Ctrl+Alt+2',fit:'Ctrl+Alt+3',save:'Ctrl+Shift+1'}
  const upgraded=restoreBindings(legacy)
  for(const [id,key] of Object.entries(legacy))assert.equal(upgraded[id],key)
  assert.equal(new Set(Object.values(upgraded)).size,Object.keys(defaults).length)
  for(const [i,id] of ids.entries()){
    const event={ctrlKey:true,altKey:true,key:String(i+1),code:'Digit'+(i+1)}
    assert.ok(matches(defaults,event,id))
    assert.ok(!matches(upgraded,event,id))
    assert.equal(bindingError(upgraded,id,upgraded[id]),'')
    assert.match(bindingError(defaults,'edit',defaults[id]),/所选卡片同宽/)
    const changed=restoreBindings({...defaults,[id]:'F7'})
    assert.ok(matches(changed,{key:'F7'},id))
    assert.ok(!matches(changed,event,id))
  }
  assert.deepEqual(restoreBindings(upgraded),upgraded)
})

test('shortcut matching excludes composition and allows reassigning secondary redo',()=>{
  assert.equal(combo({ctrlKey:true,key:'v',isComposing:true}),'')
  assert.equal(combo({key:'!',code:'Digit1',shiftKey:true,ctrlKey:true}),'Ctrl+Shift+1')
  const e={ctrlKey:true,shiftKey:true,key:'Z'}
  assert.equal(matches(defaults,e,'redo'),true)
  assert.equal(matches({...defaults,new:'Ctrl+Shift+Z'},e,'redo'),false)
  assert.equal(matches({...defaults,redo:'F6'},e,'redo'),false)
})
