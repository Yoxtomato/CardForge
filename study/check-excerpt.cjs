const assert=require('node:assert/strict')
const {once}=require('node:events')
const path=require('node:path')
const fs=require('node:fs')

// A rotated page with an offset CropBox, followed by a page with only a drawing.
// Generated in the test profile. No external sample files or PDF writer needed.
function rotationFixture(){
  const stream=body=>'<< /Length '+body.length+' >>\nstream\n'+body+'\nendstream'
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 340 250] >>',
    '<< /Type /Page /Parent 2 0 R /Rotate 90 /CropBox [20 10 320 240] /Resources << /Font << /F 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Page /Parent 2 0 R /Resources << >> /Contents 7 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    stream('BT /F 20 Tf 70 120 Td (Rotated text) Tj ET'),
    stream('0.3 0.5 0.7 rg 40 80 250 65 re f')
  ]
  let pdf='%PDF-1.5\n',table='xref\n0 8\n0000000000 65535 f \n'
  objects.forEach((body,i)=>{
    table+=String(pdf.length).padStart(10,'0')+' 00000 n \n'
    pdf+=(i+1)+' 0 obj\n'+body+'\nendobj\n'
  })
  return pdf+table+'trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF\n'
}

module.exports=async(win,profile,choices)=>{
  assert.equal(profile,process.env.CARDFORGE_DATA_DIR)
  const wc=win.webContents,run=s=>wc.executeJavaScript(s)
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const el=s=>'document.querySelector('+JSON.stringify(s)+')'
  const click=s=>run(el(s)+'.click()')
  const ready="!document.body.inert && document.querySelector('#cards').dataset.ready"
  async function wait(expr){
    for(let i=0;i<150;i++){if(await run(expr))return;await delay(60)}
    throw Error(expr)
  }
  async function shot(name){
    const capture=()=>wc.capturePage(undefined,{stayHidden:true,stayAwake:true})
    await capture()
    await delay(260)
    fs.writeFileSync(path.join(profile,name+'.png'),(await capture()).toPNG())
  }
  async function mouse(type,x,y,held=false){
    wc.sendInputEvent({type,x:Math.round(x),y:Math.round(y),button:'left',clickCount:1,modifiers:held?['leftButtonDown']:[]})
    await delay(35)
  }
  async function tap(s){
    const [x,y]=await run('((r)=>[r.x+r.width/2,r.y+r.height/2])('+el(s)+'.getBoundingClientRect())')
    await mouse('mouseMove',x,y)
    await mouse('mouseDown',x,y)
    await mouse('mouseUp',x,y)
  }
  await wait(ready+"==='zh'")
  await click('#lang')
  await click('#createHere')
  await wait(el('#editor')+'.open')
  await run(el('#studyName')+".value='相似三角形与测高'")
  await click('#saveStudy')
  await wait(ready+" && "+el('#cards')+".dataset.ready!=='zh'")
  const id=await run(el('#cards')+'.dataset.ready')
  const cards=()=>run('window.library.cards('+JSON.stringify(id)+').then(s=>s.cards)')
  choices.push(['树影与阳光','实地测量','旋转文字'].map((name,i)=>{
    const target=path.join(profile,name+'.pdf')
    if(i===2)fs.writeFileSync(target,rotationFixture())
    else fs.copyFileSync(path.join(__dirname,'examples','zh-0'+(i+1)+'.pdf'),target)
    return target
  }))
  await click('#addPdf')
  const layer='#pages .page[data-page="1"] .textLayer[data-ready]'
  await wait(ready+' && '+el(layer))
  const doc=await run(el('#doc')+'.value')
  const secondLayer=layer.replace('"1"','"2"')
  async function select(start,end=start,page=1){
    const [x,y,u,v]=await run('((a,b)=>{a.scrollIntoView({block:"center"});const r=a.getBoundingClientRect(),s=b.getBoundingClientRect();return [r.left+1,r.top+r.height*.5,s.right-1,s.top+s.height*.5]})(...'+JSON.stringify([start,end])+'.map(t=>[...document.querySelectorAll(\'.page[data-page="'+page+'"] .textLayer span\')].find(e=>e.textContent.includes(t))))')
    await delay(180)
    await mouse('mouseMove',x,y)
    await mouse('mouseDown',x,y)
    for(let i=1;i<=8;i++)await mouse('mouseMove',x+(u-x)*i/8,y+(v-y)*i/8,true)
    await mouse('mouseUp',u,v)
    await wait('!'+el('#excerptMenu')+'.hidden')
  }
  const card=id=>'.note[data-id="'+id+'"]'
  const mark=id=>'.pdfHighlight[data-card="'+id+'"]'
  const active=key=>el(card(key)+'.active')
  const count=n=>'document.querySelectorAll(".excerptNote").length==='+n
  await select('把树和影子')
  await tap('#makeExcerpt')
  await wait(count(1))
  const [root]=await cards()
  assert.equal(root.source.doc,doc)
  assert.equal(root.body,'把树和影子画在一起')
  assert.equal(root.parent,null)
  await select('设树干竖直','就得到树影长')
  await tap('#excerptColors [value="2"]')
  await shot('pdf-selection')
  await tap('#makeExcerpt')
  await wait(count(2))
  const child=(await cards()).find(c=>c.parent===root.id)
  assert.equal(child.color,2)
  assert.equal(child.body,child.source.text)
  assert.match(child.body,/设树干竖直.*就得到树影长。/s)
  assert.ok(child.source.rects.length>=2)
  await wait(active(child.id))
  await click('#fit')
  await shot('pdf-excerpt')
  await click('#undoCard')
  await wait(count(1)+' && !'+el(mark(child.id)))
  await click('#redoCard')
  await wait(count(2)+' && '+el(mark(child.id)))
  await click('.noteSwitch[data-branch="'+root.id+'"]')
  await wait(el(card(child.id))+'.hidden')
  await tap(mark(child.id))
  await wait(active(child.id)+' && !'+el(card(child.id))+'.hidden')
  await click('#lg')
  await wait(el('#size')+".textContent==='118%' && "+el(layer)+' && '+el('mark'+mark(child.id)))
  // On zoom the highlight must still match the actual text, not the old screen pixels.
  await shot('pdf-zoom')
  const alignment=await run('((mark,span)=>{const range=document.createRange();range.selectNodeContents(span);const a=mark.getBoundingClientRect(),b=range.getBoundingClientRect();return ["left","top","right","bottom"].map(k=>Math.abs(a[k]-b[k]))})('+el(mark(child.id))+',[...document.querySelectorAll(".textLayer span")].find(s=>s.textContent.startsWith("设树干竖直")))')
  console.log('Zoomed highlight-to-text edge deltas (px)',alignment)
  assert.ok(alignment.every(d=>d<2.5),JSON.stringify(alignment))
  await run(el('#doc')+'.selectedIndex=1;'+el('#doc')+'.dispatchEvent(new Event("change"))')
  await wait(ready+' && '+el(layer)+' && !'+el(mark(child.id)))
  await click(card(child.id))
  await wait(el('#doc')+'.value==='+JSON.stringify(doc)+' && '+el(layer)+' && '+el('mark'+mark(child.id)))
  const done=once(wc,'did-finish-load')
  wc.reload()
  await done
  await wait(ready+' && '+el(layer)+' && '+el(mark(child.id)))
  assert.deepEqual((await cards()).find(c=>c.id===child.id).source,child.source)
  await click(card(child.id))
  await wait(el(secondLayer))
  await run('((start,end)=>{start.scrollIntoView({block:"center"});window.getSelection().setBaseAndExtent(start.firstChild,0,end.firstChild,3)})(...["图中哪条直角边","高和影长"].map(t=>[...document.querySelectorAll(".textLayer span")].find(s=>s.textContent.includes(t))))')
  await wait('!'+el('#excerptMenu')+'.hidden && !'+el('#rootExcerpt')+'.hidden')
  await tap('#rootExcerpt')
  await wait(count(3))
  const cross=(await cards()).find(c=>c.id!==child.id&&c.id!==root.id)
  assert.equal(cross.parent,null)
  assert.deepEqual([...new Set(cross.source.rects.map(r=>r[0]))],[1,2])
  assert.match(cross.body,/高和影$/)
  await wait(el('.page[data-page="2"] '+mark(cross.id)))
  await run(el(card(cross.id))+".dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,button:2}))")
  await click('#deleteCard')
  await click('#confirmDelete')
  await wait(count(2)+' && !'+el(mark(cross.id)))
  await click('#undoCard')
  await wait(count(3)+' && '+el(mark(cross.id)))
  await run(el('#doc')+'.selectedIndex=2;'+el('#doc')+'.dispatchEvent(new Event("change"))')
  await wait(el(layer+'[data-main-rotation="90"]')+' && '+el('.page[data-page="2"][data-no-text] canvas'))
  const rotate=el(layer+' span')
  const partial='((span)=>{span.scrollIntoView({block:"center"});window.getSelection().setBaseAndExtent(span.firstChild,7,span.firstChild,0)})('+rotate+')'
  const key=key=>run('document.body.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,cancelable:true,key:'+JSON.stringify(key)+'}))')
  await run(partial)
  await wait('!'+el('#excerptMenu')+'.hidden')
  await key('Escape')
  await wait(el('#excerptMenu')+'.hidden && window.getSelection().isCollapsed')
  await run(partial)
  await wait('!'+el('#excerptMenu')+'.hidden')
  await key('Enter')
  await wait(count(4))
  const rotated=(await cards()).find(c=>c.body==='Rotated')
  assert.equal(rotated.parent,cross.id)
  const [,x,y,w,h]=rotated.source.rects[0]
  assert.ok(Math.abs(x-70)<1 && y<120 && y+h>120 && w>60 && w<90,JSON.stringify(rotated.source))
  await shot('pdf-rotated')
  await click('#hide')
  await click(card(rotated.id))
  await wait(el(layer)+' && '+el('mark'+mark(rotated.id)))
  await tap(mark(rotated.id))
  await wait(active(rotated.id))
  // Multiple references can cover the same word. They must remain reachable.
  await run(partial)
  await wait('!'+el('#excerptMenu')+'.hidden')
  await tap('#rootExcerpt')
  await wait(count(5))
  const duplicate=(await cards()).find(c=>c.id!==rotated.id&&c.body==='Rotated')
  await click(card(cross.id))
  await wait(active(cross.id))
  await run(el('#doc')+'.selectedIndex=2;'+el('#doc')+'.dispatchEvent(new Event("change"))')
  await wait(el(layer)+' && '+el(mark(duplicate.id)))
  await tap(mark(rotated.id))
  await wait(active(rotated.id)+' || '+active(duplicate.id))
  const firstHit=await run(el('.note.active')+'.dataset.id')
  await tap(mark(rotated.id))
  await wait(active(firstHit===rotated.id?duplicate.id:rotated.id))
  console.log('PASS PDF excerpts: real selections, color, child, fold, zoom alignment, jump across documents, reload, page range, deletion, undo, rotated crop, textless page, Escape and Enter')
  win.close()
}
