const assert = require('node:assert/strict')

// Drive Chromium's real pointer event routing (including capture and the click
// generated on release) in this profile's hidden BrowserWindow.
module.exports=async ({win,run,click,shot,wait,ready,state,reload})=>{
  const {current}=await state()
  const snapshot=()=>run('window.library.cards('+JSON.stringify(current.id)+')')
  const before=await snapshot()
  const root=before.cards.find(c=>!c.parent&&!c.image)
  const child=before.cards.find(c=>c.parent===root.id)
  const photo=before.cards.find(c=>c.image)
  const node=id=>'.note[data-id="'+id+'"]'
  const mouse=(type,x,y,pressed=false)=>win.webContents.sendInputEvent({
    type,x:Math.round(x),y:Math.round(y),button:'left',clickCount:1,
    modifiers:pressed?['leftButtonDown']:[]
  })
  const geometry=()=>run(`(()=>{
    const pos=el=>{const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}
    const result=Object.fromEntries([...document.querySelectorAll('.note:not([hidden])')].map(el=>[el.dataset.id,pos(el)]))
    result.switch=pos(document.querySelector('.noteSwitch'))
    result.edges=[...document.querySelectorAll('#edges path')].filter(e=>e.style.display!=='none').map(pos)
    result.reader=[document.querySelector('#pages').scrollTop,document.querySelector('#doc').value]
    result.scale=document.querySelector('#zoom').textContent
    return result
  })()`)
  function delta(a,b,x,y){
    for(const i of [0,1])assert.ok(Math.abs(b[i]-a[i]-(i?y:x))<1.1, JSON.stringify({a,b,x,y}))
  }
  function compare(a,b,x,y){
    for(const c of before.cards){
      if(!a[c.id])continue
      delta(a[c.id],b[c.id],c.image?0:x,c.image?0:y)
    }
    delta(a.switch,b.switch,x,y)
    a.edges.forEach((edge,index)=>delta(edge,b.edges[index],x,y))
    assert.equal(a.scale,b.scale)
    assert.deepEqual(a.reader,b.reader)
  }
  async function press(id){
    const r=(await geometry())[id]
    const x=Math.round(r[0]+r[2]/2),y=Math.round(r[1]+r[3]/2)
    assert.equal(await run(`document.elementFromPoint(${x},${y})?.closest('.note')?.dataset.id`),id)
    mouse('mouseMove',x,y)
    mouse('mouseDown',x,y,true)
    return [x,y]
  }
  async function preview(id,dx,dy){
    const [x,y]=await press(id)
    mouse('mouseMove',x+dx/2,y+dy/2,true)
    mouse('mouseMove',x+dx,y+dy,true)
    await wait("document.querySelector('#map').classList.contains('movingRoot')")
    return ()=>mouse('mouseUp',x+dx,y+dy)
  }
  const done=()=>wait("!document.querySelector('#map').classList.contains('movingRoot')")
  const idle=()=>run("document.querySelector('#noteMenu').hidden && document.querySelector('#noteEditor').hidden")
  await click('#fit')
  await click('#minus')
  const a=await geometry()
  // Use Chromium's mouse down/up so we also exercise capture and release clicks.
  async function wheelPan(button,x,y){
    const flag=button==='left'?'leftButtonDown':'rightButtonDown'
    const input=(type,options={})=>win.webContents.sendInputEvent({
      type,x,y,button,clickCount:1,modifiers:type==='mouseUp'?[]:[flag],...options
    })
    const view=()=>run(`[document.querySelector('.note.active')?.dataset.id,
      document.querySelectorAll('.note.boxed').length,document.querySelector('#noteMenu').hidden,
      document.querySelector('#selectionBox').hidden]`)
    const original=await geometry(), selection=await view()
    mouse('mouseMove',x,y)
    input('mouseDown')
    await run('void 0')
    for(const direction of [1,0]){
      input('mouseWheel',{deltaX:0,deltaY:direction?-40:40,canScroll:true})
      // In a hidden window Chromium may defer subsequent wheel events to
      // the next frame. Wait for the actual movement, not a fixed delay.
      const axis=button==='left'?'x':'y'
      const target=original[root.id][axis==='x'?0:1]-40*direction
      await wait(`Math.abs(document.querySelector('${node(root.id)}').getBoundingClientRect().${axis}-(${target}))<1`)
      const next=await geometry()
      for(const c of before.cards)delta(original[c.id],next[c.id],
        button==='left'?-40*direction:0,button==='right'?-40*direction:0)
      assert.equal(next.scale,original.scale)
      assert.deepEqual(next.reader,original.reader)
    }
    input('mouseUp')
    assert.deepEqual(await view(),selection)
  }
  const [rx0,ry0,rw,rh]=a[root.id]
  for(const button of ['left','right'])await wheelPan(button,Math.round(rx0+rw/2),Math.round(ry0+rh/2))
  assert.deepEqual((await snapshot()).cards,before.cards)
  console.log('PASS mouse-wheel axes over cards, stable zoom, no release click or menu')
  await shot('drag-before')
  let release=await preview(root.id,72,-36)
  compare(a,await geometry(),72,-36)
  assert.deepEqual((await snapshot()).cards,before.cards)
  await shot('drag-preview')
  release()
  await done()
  assert.ok(await idle())
  const saved=await snapshot()
  assert.ok(saved.cards.find(c=>c.id===root.id).layer>1)
  compare(a,await geometry(),72,-36)
  await shot('drag-after')
  await click('#undoCard')
  await wait("document.querySelector('#redoCard').disabled===false")
  compare(a,await geometry(),0,0)
  assert.deepEqual((await snapshot()).cards,before.cards)
  await click('#redoCard')
  await wait("document.querySelector('#redoCard').disabled===true")
  compare(a,await geometry(),72,-36)
  release=await preview(root.id,-26,24)
  await run("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")
  release()
  await done()
  compare(a,await geometry(),72,-36)
  assert.deepEqual((await snapshot()).cards,saved.cards)
  assert.ok(await idle())
  release=await preview(root.id,-500,0)
  release()
  await done()
  compare(a,await geometry(),72,-36)
  assert.deepEqual((await snapshot()).cards,saved.cards)
  const [rx,ry]=await press(root.id)
  mouse('mouseMove',rx+1,ry+1,true)
  mouse('mouseUp',rx+1,ry+1)
  await wait("document.querySelector('#noteMenu').hidden && !!document.querySelector('.note.active')")
  assert.deepEqual((await snapshot()).cards,saved.cards)
  await run("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")
  const [cx,cy]=await press(child.id)
  mouse('mouseMove',cx+12,cy+10,true)
  mouse('mouseUp',cx+12,cy+10)
  await run('void 0')
  assert.deepEqual((await snapshot()).cards,saved.cards)
  await run("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")
  await click('.noteSwitch')
  const folded=await geometry()
  assert.equal(folded.edges.length,0)
  release=await preview(root.id,-37,46)
  release()
  await done()
  compare(folded,await geometry(),-37,46)
  await click('.noteSwitch')
  compare(a,await geometry(),35,10)
  console.log('PASS root preview and drop at zoom, edges, unaffected neighbour, cancellation, child guard, fold, undo/redo')
  const p=await geometry()
  const [left,top,w,h]=p[root.id]
  const xShift=Math.round(left+w*.4-p[photo.id][0])
  const yShift=Math.round(top+h*.6-p[photo.id][1])
  release=await preview(photo.id,xShift,yShift)
  release()
  await done()
  const overlap=await geometry()
  delta(p[photo.id],overlap[photo.id],xShift,yShift)
  delta(p[root.id],overlap[root.id],0,0)
  assert.equal(await run(`document.elementFromPoint(${left+w*.62},${top+h*.8})?.closest('.note')?.dataset.id`),photo.id)
  await shot('drag-overlap')
  await click('#undoCard')
  await wait("document.querySelector('#redoCard').disabled===false")
  compare(p,await geometry(),0,0)
  release=await preview(photo.id,-54,24)
  release()
  await done()
  const moved=await geometry()
  delta(p[photo.id],moved[photo.id],-54,24)
  delta(p[root.id],moved[root.id],0,0)
  const persisted=(await snapshot()).cards
  assert.ok(persisted.find(c=>c.id===photo.id).layer>1)
  await reload()
  await ready()
  await wait("document.querySelector('.imageNote img')?.naturalWidth===960")
  compare(moved,await geometry(),0,0)
  assert.deepEqual((await snapshot()).cards,persisted)
  await click('#files')
  await click('#workspaceSettings')
  await click('#dragRoots')
  await click('#closePreferences')
  await click('#files')
  const [x,y]=await press(photo.id)
  mouse('mouseMove',x+80,y-38,true)
  mouse('mouseUp',x+80,y-38)
  await run('void 0')
  assert.deepEqual((await snapshot()).cards,persisted)
  await click('#files')
  await click('#workspaceSettings')
  await click('#resetPreferences')
  await click('#appearanceTab')
  await shot('appearance')
  await click('#closePreferences')
  await click('#files')
  await click('#fit')
  // Verify the speed control actually changes the wheel response.
  async function wheel(mode){
    await click('#files')
    await click('#workspaceSettings')
    await run(`(()=>{const w=document.querySelector('#wheelSpeed');w.value='${mode}';w.dispatchEvent(new Event('change'))})()`)
    await click('#closePreferences')
    await click('#files')
    await click('#zoom')
    return run(`(()=>{
      const el=document.querySelector('.imageNote')
      const base=el.getBoundingClientRect().width
      document.querySelector('#map').dispatchEvent(new WheelEvent('wheel',{clientX:1080,clientY:400,deltaY:-120}))
      return el.getBoundingClientRect().width/base
    })()`)
  }
  const slow=await wheel('slow'), fast=await wheel('fast'), normal=await wheel('normal')
  assert.ok(1<slow && slow<normal && normal<fast)
  await click('#fit')
  const g=await geometry()
  const cards=before.cards.map(c=>g[c.id])
  const x1=Math.floor(Math.min(...cards.map(r=>r[0]))-14), y1=Math.floor(Math.min(...cards.map(r=>r[1]))-12)
  const x2=Math.ceil(Math.max(...cards.map(r=>r[0]+r[2]))+10),y2=Math.ceil(Math.max(...cards.map(r=>r[1]+r[3]))+10)
  mouse('mouseMove',x1,y1)
  mouse('mouseDown',x1,y1,true)
  mouse('mouseMove',x2,y2,true)
  await wait("!document.querySelector('#selectionBox').hidden && document.querySelectorAll('.boxed').length===5")
  await shot('box-select')
  mouse('mouseUp',x2,y2)
  await wait("document.querySelector('#selectionBox').hidden && document.querySelectorAll('.boxed').length===5")
  await wheelPan('left',x1,y1)
  const prior=await snapshot()
  release=await preview(child.id,23,12)
  release()
  await done()
  const group=await geometry()
  for(const c of before.cards)delta(g[c.id],group[c.id],23,12)
  await click('#undoCard')
  await wait("!document.querySelector('#redoCard').disabled")
  assert.deepEqual((await snapshot()).cards,prior.cards)
  await run("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")
  assert.ok(await run("!document.querySelector('.boxed')"))
  console.log('PASS box select, drag via child, group undo, clear')
  console.log('PASS overlapping image stays in front, click after cancel and three wheel speeds')
  console.log('PASS picture drag, stored positions, disabled drag preference')
}
