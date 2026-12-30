const fs=require('fs'),path=require('path')
module.exports=async(win,profile,choices)=>{
 const run=s=>win.webContents.executeJavaScript(s)
 for(let i=0;i<70;i++){
  if(await run("document.querySelector('#pages').dataset.done"))break
  await new Promise(r=>setTimeout(r,100))
 }
 const capture=async()=>win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})
 await capture()
 await new Promise(r=>setTimeout(r,200))
 fs.writeFileSync(path.join(profile,'first.png'),(await capture()).toPNG())
 const check=async expr=>{if(!await run(expr))throw Error(expr);console.log('PASS',expr)}
 const guide=require('./examples/zh.json')
 const sound=require('./examples/en.json')
 const checkSource=async (lesson,id)=>{
   const {doc,rects}=lesson.cards.find(card=>card.id===id)
   await check(`document.querySelectorAll('.card').length===${lesson.cards.length} &&
     document.querySelector('#doc').value==='${doc}' &&
     document.querySelector('#pages').dataset.done==='${id}' &&
     document.querySelectorAll('#pages mark').length===${rects.length} &&
     document.querySelectorAll('#pages [data-page="${rects[0][0]}"] mark').length===${rects.length}`)
 }
 await checkSource(guide,1111)
 // KaTeX uses positioning struts that can extend past the line box.
 // Check the rendered equation against the source row and the card.
 const checkHeights=()=>check(`[...document.querySelectorAll('.noteText')].every(el=>{
   const card=el.closest('.card')
   const edge=card.getBoundingClientRect().bottom
   const source=card.querySelector('.sourceRef')?.getBoundingClientRect()
   const maxY=source?.top??edge
   const math=[...el.querySelectorAll('.katex')]
   return (!source||source.bottom<=edge+1) && el.getBoundingClientRect().bottom<=maxY+1 &&
     (math.length ? math.every(eq=>eq.getBoundingClientRect().bottom<=maxY+1)
       : el.scrollHeight<=el.clientHeight+1)
 })`)
 await check(`[...document.querySelectorAll('.excerptNote .noteText')].some(el=>el.clientHeight>2*parseFloat(getComputedStyle(el).lineHeight))`)
 await checkHeights()
 const click=selector=>run(`document.querySelector(${JSON.stringify(selector)}).click()`)
 const shot=async name=>{
  await capture()
  await new Promise(resolve=>setTimeout(resolve,260))
  fs.writeFileSync(path.join(profile,name+'.png'),(await capture()).toPNG())
 }
 const state=id=>run(`(()=>{
  const rect=id=>{const r=document.querySelector('.card[data-id="'+id+'"]').getBoundingClientRect();return [r.left,r.top]}
  const cards=[...document.querySelectorAll('.card:not([hidden])')]
  const marks=document.querySelectorAll('mark')
  const pages=document.querySelector('#pages')
  const boxes=cards.map(c=>c.getBoundingClientRect())
  const overlap=boxes.some((a,i)=>boxes.slice(i+1).some(b=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top))
  const edges=[...document.querySelectorAll('#edges path')].filter(e=>e.style.display!=='none')
  return {count:cards.length,anchor:rect(${id}),other:rect(${id>=2000?2120:1120}),overlap,
   outline:document.querySelectorAll('#outline>div:not([hidden])').length,edges:edges.length,
   active:document.querySelector('.card.active')?.dataset.id,
   pdf:[pages.scrollTop,pages.scrollLeft,pages.dataset.done,marks.length,document.querySelector('#doc').value,document.querySelector('#size').textContent],
   scale:document.querySelector('#zoom').textContent}
 })()`)
 const assert=require('node:assert/strict')
 const geometry=(v,count)=>{
  assert.equal(v.count,count)
  assert.equal(v.edges,count-1)
  assert.equal(v.outline,count)
  assert.equal(v.overlap,false)
 }
 const anchored=(a,b)=>{
  assert.deepEqual(a.pdf,b.pdf)
  assert.equal(a.scale,b.scale)
  assert.ok(Math.hypot(...a.anchor.map((v,i)=>v-b.anchor[i]))<=1)
 }
 const before=await state(1110)
 await click('#files')
 await check("document.querySelector('.note.active').getBoundingClientRect().right<innerWidth")
 await shot('workspace-guide')
 await click('#files')
 geometry(before,22)
 await check("(()=>{const b=document.querySelector('.switch[data-branch=\"1110\"]'),r=b.getBoundingClientRect();return b===document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)})()")
 await run("document.querySelector('#pages canvas').dataset.probe='same-page'")
 await click('.switch[data-branch="1110"]')
 const folded=await state(1110)
 geometry(folded,20)
 anchored(before,folded)
 assert.equal(folded.active,'1110')
 assert.ok(folded.other[1]<before.other[1])
 await shot('collapsed')
 await click('#outlineToggle')
 await click('.chevron[data-branch="1110"]')
 await click('#outlineToggle')
 const after=await state(1110)
 geometry(after,22)
 anchored(before,after)
 assert.equal(after.active,'1111')
 await check("document.querySelector('#pages canvas').dataset.probe==='same-page'")
 console.log('PASS anchor, compaction, outline, PDF and restored selection',JSON.stringify(folded))
 await click('#fit')
 await click('.switch[data-branch="1110"]')
 await click('.switch[data-branch="1100"]')
 geometry(await state(1100),16)
 await click('.switch[data-branch="1100"]')
 geometry(await state(1100),20)
 await click('#branches')
 await click('[data-all="close"]')
 geometry(await state(1000),1)
 await click('#fit')
 await click('.switch[data-branch="1000"]')
 geometry(await state(1000),4)
 await click('#fit')
 await check("(()=>{const r=document.querySelector('.switch[data-branch=\"1100\"]').getBoundingClientRect();return r.right<innerWidth-4 && parseInt(document.querySelector('#zoom').textContent)<=140})()")
 await shot('level-one')
 await click('#outlineToggle')
 await click('#fit')
 await click('#branches')
 await shot('branch-menu')
 await click('#branches')
 await click('#outlineToggle')
 await click('.card[data-id="1000"]')
 await run("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'2',bubbles:true}))")
 geometry(await state(1000),10)
 await click('#branches')
 await click('[data-all="open"]')
 geometry(await state(1000),22)
 await click('.card[data-id="1111"]')
 await click('#home')
 console.log('PASS nested, fold all, level 1/2, unfold all')
 await check("(()=>{const a=document.querySelector('.active').getBoundingClientRect(),x=a.x+13,y=a.y+13;document.querySelector('main').dispatchEvent(new WheelEvent('wheel',{clientX:x,clientY:y,deltaY:-90}));const b=document.querySelector('.active').getBoundingClientRect();return b.width>a.width&&Math.abs(b.x+13*b.width/a.width-x)<3})()")
 await check("(()=>{const m=document.querySelector('main'),el=document.querySelector('.active'),x=el.getBoundingClientRect().left;m.setPointerCapture=()=>{};m.dispatchEvent(new PointerEvent('pointerdown',{button:2,clientX:300,clientY:300}));m.dispatchEvent(new PointerEvent('pointermove',{clientX:350,clientY:290}));m.dispatchEvent(new PointerEvent('lostpointercapture'));return Math.abs(el.getBoundingClientRect().left-x-50)<2})()")
 const wait=async id=>{for(let i=0;i<80;i++){if(await run("document.querySelector('#pages').dataset.done==='"+id+"'"))return; await new Promise(r=>setTimeout(r,100))}throw Error("timeout "+id)}
 await click('#hide')
 await click('.card[data-id="1121"]')
 await wait(1121)
 await check("!document.querySelector('#reader').hidden && document.querySelector('#pages').scrollTop>0")
 await checkSource(guide,1121)
 await click('.card[data-id="1311"]')
 await wait(1311)
 await checkSource(guide,1311)
 await click('#lang')
 await click('[data-study="en"]')
 await wait(2111)
 await checkSource(sound,2111)
 await checkHeights()
 await shot('sound')
 const beforeSound=await state(2110)
 await click('.switch[data-branch="2110"]')
 const foldedSound=await state(2110)
 geometry(foldedSound,20)
 anchored(beforeSound,foldedSound)
 await click('.switch[data-branch="2110"]')
 geometry(await state(2110),22)
 console.log('PASS cross-page and cross-document highlights, second example fold/restore')
 await require('./check-library.cjs')({win,profile,choices,run,click,shot})
}
