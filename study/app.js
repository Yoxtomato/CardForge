import * as pdf from '../node_modules/pdfjs-dist/build/pdf.mjs'
import {createLocalReader} from './local-reader.mjs'
import {setupExcerpts} from './excerpt.mjs'
import {setupLibrary,showList,notify} from './library-ui.mjs'
import {createNotes} from './notes.mjs'
import {zoomSpeed,wheelPan} from './preferences.mjs'
import {setupMcp} from './mcp-ui.mjs'
pdf.GlobalWorkerOptions.workerSrc=new URL('../node_modules/pdfjs-dist/build/pdf.worker.mjs',import.meta.url).href
const $=id=>document.getElementById(id), map=$('map'),scroll=$('pages'),reader=$('reader')
let dx=0,dy=0,z=1,pz=1,job=0,drag
let scene
let workspaceShift=0
const api=window.library
let study=null, switching=false, saveTimer, lastCenter, selected='zh'
const book=()=>study?.books.find(b=>b.id===study.activeId)
const local=createLocalReader(pdf,scroll,position=>{
 const item=book()
 if(!item)return
 item.position=position
 ui.progress(position.page)
 scheduleSave()
},notify)
const ui=setupLibrary({current:()=>study,transact,chooseBook})
const clamp=(value,min,max)=>Math.max(min,Math.min(value,max))
const notes=createNotes({
 getView:()=>({dx,dy,z,left:left(),right:innerWidth-$('outline').offsetWidth,top:map.offsetTop}),
 setScene:next=>{scene=next;draw()},
 pan:(x,y)=>{dx+=x;dy+=y;draw()},
 center,visit:choose,fit:()=> $('fit').click(),
 bookName:id=>study?.books.find(b=>b.id===id)?.name||'原文已移除',
 syncExcerpts:()=>{
  const item=book()
  if(!item||reader.hidden)return
  const sources=notes.excerpts(item.id)
  const id=notes.current()?.id
  const active=sources.some(s=>s.id===id)?id:sources.find(s=>s.id===scroll.dataset.done)?.id
  local.setExcerpts(sources,active)
  if(scroll.dataset.done)scroll.dataset.done=active||item.id
 }
})
const quote=setupExcerpts({scroll,current:book,notes,notify,locate:id=>{
 if(!switching&&notes.locate(id)){
  local.activate(id)
  scroll.dataset.done=id
  scheduleSave()
 }
}})
function link(id,fn){$(id).onclick=fn}

function draw(){
 if(!scene)return
 if(study){
  const cover=$('cover')
  Object.assign(cover.style,{zoom:z,left:dx/z+'px',top:dy/z+'px'})
  lastCenter=[mid(),map.clientHeight/2]
  scheduleSave()
 }
 // On large maps, keep world geometry for every card, but only update
 // screen coordinates inside a padded viewport. Edges may cross it even if
 // both endpoints are offscreen. Keep active editors and demos live.
 const cull=scene.visible.length>=180
 const right=innerWidth+200,bottom=innerHeight+200
 for(const n of scene.visible){
  let x=dx+n.x*z,y=dy+n.y*z
  if(cull||n.culled){
   const outside=cull&&!n.demo?.running&&!n.el.classList.contains('inEdit')&&
     (x>right||x+n.w*z < -200||y>bottom||y+n.h*z < -200)
   if(!!n.culled!==outside){
    n.culled=outside
    n.el.style.display=outside?'none':''
    if(n.switch)n.switch.style.display=outside?'none':''
   }
   if(outside){
    if(!n.up)continue
    const a=dx+(n.up.x+n.up.w)*z,b=dy+(n.up.y+n.up.h/2)*z,c=y+n.h*z/2
    if((a>right&&x>right)||(x < -200&&a < -200)||(b>bottom&&c>bottom)||(b < -200&&c < -200)){
     if(!n.edgeCulled){n.path.style.visibility='hidden';n.edgeCulled=true}
     continue
    }
   }
  }
  if(n.edgeCulled){n.path.style.visibility='';n.edgeCulled=false}
  if(!n.culled){
  // Keep line wrapping in world units. CSS zoom reflows long paragraphs at
  // small scales, so their rendered height can exceed the measured branch.
  Object.assign(n.el.style,{transformOrigin:'0 0',transform:'scale('+z+')',left:x+'px',top:y+'px'})
  n.el.style.setProperty('--grip',8/z+'px')
  if(n.switch){
   const size=clamp(18*z,11,38)
   Object.assign(n.switch.style,{left:x+n.w*z+size/2+1+'px',top:y+n.h*z/2+'px'})
   n.switch.style.setProperty('--diameter',size+'px')
  }
  }
  if(n.up){
   const u=n.up,a=dx+(u.x+u.w)*z,b=dy+(u.y+u.h/2)*z,c=y+n.h*z/2,m=(x+a)/2+9*z
   const r=Math.min(8*z,Math.abs(c-b)/2),v=Math.sign(c-b)*r
   n.path.setAttribute('stroke-width',Math.max(1,2.3*z))
   n.path.setAttribute('d',`M${a} ${b} H${m-r} Q${m} ${b} ${m} ${b+v} V${c-v} Q${m} ${c} ${m+r} ${c} H${x}`)
  }
 }
 $('zoom').textContent=Math.round(z*100)+'%'
 notes.position()
}
function sidebar(){return $('list').offsetWidth}
function left(){return sidebar()+(reader.hidden?0:reader.offsetWidth)}
function readerWidth(target){
 return clamp(target,315,Math.max(315,(innerWidth-sidebar())*.66))
}
function mid(){return (left()+innerWidth-$('outline').offsetWidth)/2}
function center(n,locate=false){
 let cx=mid()
 if(locate){
  const search=$('cardFind').getBoundingClientRect()
  const right=innerWidth-$('outline').offsetWidth
  const end=search.width&&search.left-left()>260?Math.min(right,search.left):right
  const available=Math.max(160,end-left()-44)
  cx=(left()+end)/2
  z=clamp(Math.min(Math.max(z,1),available/n.w,(map.clientHeight-72)/n.h),.45,2)
 }
 dx=cx-(n.x+n.w/2)*z
 const top=(map.clientHeight-n.h*z)/2
 dy=(locate?Math.max(28,top):top)-n.y*z
 draw()
}
function home(){
 if(!study?.tutorial||!scene.visible.length){
  z=1
  if(scene.visible.length)return center(notes.focus()||scene.visible[0])
  dx=mid();dy=map.clientHeight/2;draw();return
 }
 const n=notes.focus()||scene.visible[0],w=innerWidth-left()-$('outline').offsetWidth
 const bounds=scene.bounds
 let top=n.y,bottom=n.y+n.h
 for(let k=n.up;k;k=k.up){
  top=Math.min(top,k.y)
  bottom=Math.max(bottom,k.y+k.h)
 }
 const h=map.clientHeight
 z=clamp(Math.min((w-54)/(n.x+n.w-bounds.left),(h-110)/(bottom-top)),.55,1.13)
 dx=Math.min(mid()-(bounds.left+n.x+n.w)*z/2,innerWidth-$('outline').offsetWidth-30-(n.x+n.w)*z)
 dy=h/2-(n.y+n.h/2)*z
 // Keep the root in view if it fits without clipping the selected card.
 if((bottom-top)*z<=h-90)dy=clamp(dy,36-top*z,h-54-bottom*z)
 draw()
}
function scale(v,x=mid(),y=map.clientHeight/2){
 const next=clamp(v,.09,3.6);dx=x-(x-dx)*next/z;dy=y-(y-dy)*next/z;z=next;draw()
}
// Some wheel events omit the button mask. Track only presses on the canvas.
let heldButtons=0
map.addEventListener('pointerdown',e=>{heldButtons=e.buttons},true)
function releaseButtons(){heldButtons=0}
document.addEventListener('pointerup',releaseButtons,true)
document.addEventListener('pointercancel',releaseButtons,true)
window.addEventListener('blur',releaseButtons)
map.onwheel=e=>{
 e.preventDefault()
 const buttons=e.buttons||heldButtons
 const pan=wheelPan(e,buttons)
 if(pan){
  const {vertical,delta}=pan
  if(!delta)return
  if(buttons&3){
   if(!notes.startWheelPan())return
   // Once the wheel wins, ignore pointer drift and the release context menu.
   moved=true;pressedCard=null;drag=null;map.classList.remove('drag')
  }else if(notes.dragging()||drag)return
  notes.hideTools()
  const unit=e.deltaMode===1?16:e.deltaMode===2?(vertical?map.clientHeight:map.clientWidth):1
  if(vertical)dy-=delta*unit
  else dx-=delta*unit
  draw()
  return
 }
 if(buttons&3||notes.dragging())return
 notes.hideTools()
 scale(z*Math.exp(-e.deltaY*.0014*zoomSpeed()),e.clientX,e.clientY-map.offsetTop)
}
let moved=false, pressedCard=null
map.oncontextmenu=e=>{
 e.preventDefault()
 // Pointer capture sends a right click to the map on Windows. Keep the hit from pointerdown.
 if(!moved)notes.context(e,e.target.closest('.note')||pressedCard)
 pressedCard=null
}
map.ondblclick=e=>{
 if(!e.target.closest('button,.card'))notes.blank(e,true)
}
map.onpointerdown=e=>{
 if(notes.dragging())return
 moved=false
 pressedCard=e.button===2?e.target.closest('.note'):null
 if(e.button===0){
  if(!e.target.closest('button,.card'))notes.startBox(e)
  return
 }
 drag={x:e.clientX-dx,y:e.clientY-dy,sx:e.clientX,sy:e.clientY};map.setPointerCapture(e.pointerId)
}
map.onpointermove=e=>{
 if(!drag)return
 if(!moved&&Math.hypot(e.clientX-drag.sx,e.clientY-drag.sy)<3)return
 moved=true;notes.hideTools();map.classList.add('drag')
 dx=e.clientX-drag.x;dy=e.clientY-drag.y;draw()
}
map.onlostpointercapture=()=>{drag=null;map.classList.remove('drag')}
link('zoom',()=>scale(1));link('plus',()=>scale(z*1.22));link('minus',()=>scale(z/1.22))
link('home',home);link('fit',()=>{
 const b=scene.bounds
 if(!b)return home()
 z=clamp(Math.min((map.clientHeight-115)/(b.bottom-b.top),(innerWidth-left()-$('outline').offsetWidth-86)/(b.right-b.left)),.09,1.4)
 dx=mid()-(b.left+b.right)*z/2;dy=map.clientHeight/2-(b.top+b.bottom)*z/2;draw()
})
function panel(open){
 const was=left();reader.hidden=!open;$('open').hidden=open;$('pdfToggle').classList.toggle('on',open)
 dx+=(left()-was)/2;draw()
}
function choose(n){
 if(!n.doc)return center(n)
 const item=study.books.find(b=>b.id===String(n.doc))
 if(!item){notify('原文已移除，可在工作区重新加入 PDF');return}
 if(!reader.hidden&&item===book()&&local.activate(n.id,true)){
  quote.reset()
  scroll.dataset.done=n.id
  scheduleSave()
 }else chooseBook(item,n)
 if(dx+n.x*z<left()||dx+(n.x+n.w)*z>innerWidth-$('outline').offsetWidth)center(n)
}
function toggle(){
 if(!study)return
 if(!reader.hidden){remember();stopReading()}
 panel(reader.hidden)
 if(!reader.hidden)readLocal()
}
for(const id of ['pdfToggle','open','hide'])link(id,toggle)
link('files',()=>showList($('list').hidden))
function menu(open){
 $('branchMenu').hidden=!open
 $('branches').setAttribute('aria-expanded',String(open))
 if(open){
  $('branchName').textContent=notes.branch()?.title||'当前分支'
 }
}
link('branches',()=>menu($('branchMenu').hidden))
for(const button of $('branchMenu').querySelectorAll('button')){
 button.onclick=()=>{
  menu(false)
  if(button.id==='arrangeMap')notes.arrange()
  else if(button.dataset.all)notes.levels(button.dataset.all==='open'?Infinity:0,true)
  else notes.levels(Number(button.dataset.level))
 }
}
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#branchTools'))menu(false)})
document.addEventListener('keydown',e=>{
 if(e.key==='Escape')menu(false)
 if(!scene||!study?.tutorial||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||e.target.closest?.('select,input,textarea,dialog')||!/^[1-5]$/.test(e.key))return
 e.preventDefault()
 menu(false)
 notes.levels(Number(e.key))
})
link('outlineToggle',()=>{let el=$('outline');el.hidden=!el.hidden;$('outlineToggle').classList.toggle('on',!el.hidden);$('hint').hidden=!study?.tutorial||!el.hidden;dx+=el.hidden?122:-122;draw()})
function resizeReader(){
 quote.reset()
 if(reader.hidden)return
 if(!study)return
 $('size').textContent=Math.round(pz*100)+'%'
 local.resize(pz).catch(e=>notify(e.message))
}
for(const [id,factor]of [['sm',.85],['size',0],['lg',1.18]])link(id,()=>{
 pz=factor?clamp(pz*factor,.65,2.4):1
 resizeReader()
})
const handle=$('handle')
handle.onpointerdown=e=>handle.setPointerCapture(e.pointerId)
handle.onpointermove=e=>{if(handle.hasPointerCapture(e.pointerId))reader.style.width=readerWidth(e.clientX-sidebar())+'px'}
handle.onlostpointercapture=()=>{
 if(study){
  study.view.width=reader.offsetWidth/innerWidth
  recenter()
 }
 resizeReader()
}
let timer
window.onresize=()=>{
 notes.cancelMove()
 if(study)recenter()
 clearTimeout(timer)
 timer=setTimeout(resizeReader,130)
}
window.addEventListener('workspace-resize',()=>{
 const width=reader.offsetWidth
 notes.hideTools()
 recenter()
 const n=notes.focus()
 if(sidebar()){
  // Move only enough to keep the selected card in the narrower viewport.
  workspaceShift=0
  if(n){
   const r=n.el.getBoundingClientRect()
   const end=innerWidth-$('outline').offsetWidth-24
   if(r.left<end&&r.right>left())
    workspaceShift=Math.max(left()+24-r.left,Math.min(0,end-r.right))
   dx+=workspaceShift
   draw()
  }
 }else if(workspaceShift){
  dx-=workspaceShift
  workspaceShift=0
  draw()
 }
 if(width!==reader.offsetWidth)resizeReader()
})
$('doc').onchange=()=>chooseBook(study?.books.find(b=>b.id===$('doc').value))

function recenter(){
 if(!study)return
 reader.style.width=readerWidth(innerWidth*study.view.width)+'px'
 if(lastCenter){
  dx+=mid()-lastCenter[0]
  dy+=map.clientHeight/2-lastCenter[1]
 }
 draw()
}
function remember(){
 const item=book()
 const position=local.getPosition()
 if(item&&position)item.position=position
 study.view={x:(mid()-dx)/z,y:(map.clientHeight/2-dy)/z,z,width:study.view.width,open:!reader.hidden,
  focus:notes.current()?.id,folded:notes.folded()}
 return [study.id,study.view,study.activeId,item?.position||null]
}
function scheduleSave(){
 clearTimeout(saveTimer)
 if(study&&!switching)saveTimer=setTimeout(()=>{
  if(study&&!switching)api.save(...remember()).catch(e=>notify('保存失败，'+e.message))
 },350)
}
window.addEventListener('beforeunload',event=>{
 if(!notes.canClose()){event.preventDefault();return}
 if(study&&!switching&&!api.finish(...remember()))console.error('未能保存最后的阅读位置')
})
function stopReading(){
 quote.reset()
 ++job
 local.close()
 delete scroll.dataset.done
 scroll.replaceChildren()
 scroll.scrollTop=scroll.scrollLeft=0
}
async function readLocal(jump=null){
 if(!study||reader.hidden)return
 const item=book(),id=++job
 pz=item?.position.zoom||1
 $('size').textContent=Math.round(pz*100)+'%'
 ui.progress(null)
 ui.readerMessage(item)
 for(const key of ['sm','lg','size'])$(key).disabled=true
 if(!item)return
 if(item.missing){ui.readerMessage(item,'找不到原文件');return}
 try{
  const bytes=await api.bytes(study.id,item.id)
  if(id!==job)return
  const focus=jump||notes.current()
  const source=focus?.doc&&String(focus.doc)===item.id?focus:null
  await local.open(bytes,item.position,notes.excerpts(item.id),source?.id,!!jump)
  if(id!==job)return
  for(const key of ['sm','lg','size'])$(key).disabled=false
  scroll.dataset.done=source?.id||item.id
 }catch(e){
  if(id!==job)return
  if(/ENOENT|ENOTDIR/.test(e.message))item.missing=true
  ui.renderBooks()
  ui.readerMessage(item,e.message)
 }
}
// Flush the outgoing document even when a switch follows the last wheel event immediately.
async function chooseBook(item,jump=null){
 if(!item||!study||switching)return
 const outgoing=remember()
 stopReading()
 study.activeId=item.id
 panel(true)
 ui.renderBooks()
 api.save(...outgoing).catch(e=>notify(e.message))
 api.save(...remember()).catch(e=>notify(e.message))
 readLocal(jump)
}
async function display(state){
 workspaceShift=0
 moved=false;drag=null;pressedCard=null;releaseButtons()
 notes.clear()
 ui.dismiss()
 clearTimeout(timer);clearTimeout(saveTimer)
 stopReading()
 menu(false)
 selected=state.selected
 study=state.current
 ui.setPicker(state)
 $('cards').replaceChildren()
 $('edges').replaceChildren()
 $('outline').replaceChildren()
 $('doc').replaceChildren()
 $('doc').disabled=false
 for(const key of ['sm','lg','size'])$(key).disabled=false
 scene=null
 lastCenter=null
 document.body.classList.toggle('empty',!selected)
 $('emptyLibrary').hidden=!!selected
 if(!selected){
  reader.hidden=$('open').hidden=$('hint').hidden=true
  return
 }
 scene={visible:[]}
 const view=study.view
 reader.style.width=readerWidth(innerWidth*view.width)+'px'
 panel(view.open)
 z=view.z
 dx=mid()-view.x*z
 dy=map.clientHeight/2-view.y*z
 draw()
 ui.renderBooks()
 const sources=study.tutorial?study.sources:null
 const firstSource=sources?.find(c=>String(c.doc)===study.activeId)
 await notes.load(study.id,sources,view.focus||(firstSource?String(firstSource.id):null),view.folded)
 if(view.fresh)home()
 const focus=notes.current()
 if(view.open)readLocal(view.fresh&&focus?.doc&&String(focus.doc)===study.activeId?focus:null)
}
// Native dialogs and library mutations are serialized. PDF rendering stays cancellable.
async function transact(action){
 if(switching)return false
 if(!await notes.finish()||switching)return false
 switching=true
 clearTimeout(saveTimer)
 $('lang').disabled=true
 document.body.inert=true
 try{
  if(study)await api.save(...remember())
  const state=await action()
  if(!state)return false
  await display(state)
  return true
 }catch(e){
  $('lang').value=selected
  if($('editor').open)$('formError').textContent=e.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
  else notify(e.message)
  console.error(e)
  return false
 }finally{
  document.body.inert=false
  $('lang').disabled=false
  switching=false
 }
}
setupMcp({notes,current:()=>study,busy:()=>switching||!!drag,notify,transact})
transact(()=>api.state())
