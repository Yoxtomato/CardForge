import {layoutNotes,planMove,planAlignment} from './note-layout.mjs'
import {setupFindTags} from './find-tags.mjs'
import {setupLinks} from './card-links.mjs'
import {sizeCards,setCardWidth,minWidth,maxWidth,standardWidth,groupWidths} from './card-width.mjs'
import {mountDemo,looksLikeDemo,unwrapDemo,sampleDemo} from './demo.mjs'
import {dragTargets,dropCandidate,dropAction,selectionDrop} from './branch-drop.mjs'
import {notify} from './library-ui.mjs'
import {dragRootsEnabled,matchesShortcut,shortcutLabel} from './preferences.mjs'
import {mathFonts,fitMath} from './formula.mjs'
import {prepareBody,showBody,clearMarkdown} from './markdown.mjs'
import {createContentRenderer} from './card-content.mjs'
import {setupImageViewer} from './image-viewer.mjs'

const $ = id => document.getElementById(id)
const api = window.library
const colors = ['#fff6a7','#afd2fd','#abe5cc','#ffd3ae','#f7c2cf','#d7c6fb']
const names = ['浅黄','天蓝','薄荷','杏橙','浅粉','淡紫']
const clamp = (v,lo,hi) => Math.max(lo,Math.min(hi,v))
const make = (parent,tag,cls,text) => {
  const el=document.createElement(tag)
  el.className=cls
  if(text)el.textContent=text
  parent.append(el)
  return el
}
const editor=$('noteEditor'), title=$('noteTitle'), body=$('noteBody')
const demoPanel=$('demoPanel'), demo=$('demoSource'), demoToggle=$('demoToggle')
const menu=$('noteMenu'), quick=$('quickAdd')
const cardLayer=$('cards'), outline=$('outline')
const width=244

export function createNotes({getView,setScene,pan,center,fit,visit,bookName,syncExcerpts}) {
  let sources=null
  let study=null, selected=null, model=null, nodes=[], visible=[], draft=null, pending=null
  let menuAnchor=null, composing=false, preview=null
  let pointer=null, pasting=false
  const urls=new Map()
  const viewer=setupImageViewer()
  function toggleTask(n,at){
    if(draft||pending||move||links.picking()||document.body.inert||!n.el.isConnected)return
    const body=n.body.slice(0,at)+(n.body[at]===' '?'x':' ')+n.body.slice(at+1)
    select(n)
    command({type:'edit',id:n.id,body})
  }
  const renderContent=createContentRenderer({
    toggleTask,
    picture:n=>picture(n.el,n),
    demo(n,old){
      const id=study
      const keep=old?.demoHtml===n.demoHtml
      mountDemo(n,code=>api.demoPage(id,code),()=>{
        if(!draft&&!pending)edit(n,'demo')
      },keep?old.demo:null)
      if(keep)old.el.remove()
    }
  })
  const find=setupFindTags({getNodes:()=>nodes,jump,editor,notify})
  const links=setupLinks({jump,command,notify,getView,ready:()=>!draft&&!pending&&!move})
  function jump(n){
    if(draft||pending||move)return
    hideTools()
    for(let p=n.up;p;p=p.up)closed().delete(p.id)
    if(n.el.hidden)reflow()
    select(n)
    center(n,true)
    if(!outline.hidden)n.row.scrollIntoView({block:'nearest'})
    n.el.animate([{boxShadow:'0 0 0 6px #458bff96'},{boxShadow:'0 0 0 12px #458bff00'}],{duration:650})
  }
  $('findCard').onclick=()=>{if(!move&&!pending){hideTools();find.open()}}
  function releaseImages(keep=new Set()){
    for(const [id,entry] of urls)if(!keep.has(id)){
      urls.delete(id)
      if(entry.url)URL.revokeObjectURL(entry.url)
    }
  }
  function picture(button,n){
    const {id}=n.image
    button.classList.add('imageNote')
    const frame=make(button,'span','picture')
    const img=make(frame,'img','')
    img.draggable=false
    img.alt=n.title||'粘贴的图片'
    viewer.attach(frame)
    const missing=()=>{
      frame.classList.add('missingPicture')
      frame.textContent='图片不可用'
      frame.title='请检查学习集中的 图片/'+id+'.png'
    }
    img.onerror=missing
    if(!urls.has(id)){
      const entry={}
      urls.set(id,entry)
      entry.ready=api.image(study,n.id).then(bytes=>{
        if(urls.get(id)!==entry)return
        entry.url=URL.createObjectURL(new Blob([bytes],{type:'image/png'}))
        return entry.url
      }).catch(()=>{if(urls.get(id)===entry)urls.delete(id)})
    }
    urls.get(id).ready.then(url=>{
      if(!img.isConnected)return
      if(url)img.src=url
      else missing()
    })
  }
  const closedByStudy=new Map()
  const closed=()=>closedByStudy.get(study)
  const focus=()=>visible.find(n=>n.id===selected)
  function clear(){
    links.clear()
    find.close()
    markGroup(new Set())
    for(const n of nodes)n.stopDemo?.()
    cancelMove()
    releaseImages()
    clearMarkdown()
    pointer=null
    hideTools()
    preview=null
    cancel()
    study=selected=model=sources=null
    visible=[];nodes=[]
    $('noteTools').hidden=true
    delete cardLayer.dataset.ready
    outline.classList.remove('noteOutline')
  }
  async function load(id,originals=null,focusId=null,folded=[]){
    study=id
    sources=originals&&new Map(originals.map(c=>[String(c.id),c]))
    if(!closedByStudy.has(id))closedByStudy.set(id,new Set(Array.isArray(folded)?folded:[]))
    const data=await api.cards(id)
    if(study!==id)return
    $('noteTools').hidden=false
    outline.classList.add('noteOutline')
    await render(data)
    if(study!==id)return
    select(nodes.find(n=>n.id===focusId)||(sources?nodes[0]:null))
  }
  function current(){
    return nodes.find(n=>n.id===selected)
  }
  function branch(){
    const n=focus()||visible[0]
    return n?.kids.length?n:n?.up||n
  }
  function levels(depth,all=false){
    if(draft||pending||move||!nodes.length)return
    hideTools()
    const anchor=all?visible[0]:branch()
    const {x,y}=anchor
    function set(n,d){
      if(!n.kids.length)return
      if(d>0)closed().delete(n.id)
      else closed().add(n.id)
      n.kids.forEach(child=>set(child,d-1))
    }
    if(all)nodes.filter(n=>!n.up).forEach(n=>set(n,depth))
    else set(anchor,depth)
    reflow()
    pan((x-anchor.x)*getView().z,(y-anchor.y)*getView().z)
  }
  let group=new Set()
  function markGroup(hits){
    for(const n of group)if(!hits.has(n))n.el.classList.remove('boxed')
    for(const n of hits)if(!group.has(n))n.el.classList.add('boxed')
    group=hits
  }
  function select(n){
    if(group.size)markGroup(new Set())
    selected=n?.id||null
    while(n&&n.el.hidden)n=n.up
    for(const node of nodes){
      node.el.classList.toggle('active',node===n)
      node.label.classList.toggle('on',node===n)
    }
  }
  function toggle(n){
    if(draft||pending||move)return
    hideTools()
    const set=closed()
    if(set.has(n.id))set.delete(n.id)
    else set.add(n.id)
    const before={x:n.x,y:n.y}
    reflow()
    pan((before.x-n.x)*getView().z,(before.y-n.y)*getView().z)
  }
  function reflow(){
    const scene=layoutNotes(nodes,closed())
    visible=scene.visible
    const show=new Set(visible)
    for(const n of nodes){
      n.el.hidden=n.row.hidden=!show.has(n)
      if(n.el.hidden)n.stopDemo?.()
      const layer=Math.min(n.treeRoot?.layer||0,1000000000)*2
      n.el.style.zIndex=String(layer)
      if(n.switch)n.switch.style.zIndex=String(layer+1)
      if(n.path)n.path.style.display=n.el.hidden?'none':''
      if(!n.switch)continue
      n.switch.hidden=n.el.hidden
      for(const button of [n.switch,n.chevron]){
        button.setAttribute('aria-expanded',String(!closed().has(n.id)))
        button.title=closed().has(n.id)?'展开分支':'折叠分支'
      }
    }
    select(current())
    setScene(scene)
  }
  async function render(data,preserve=false){
    const id=study
    const plans=new Map()
    for(const card of data.cards){
      if(card.body.trim())plans.set(card.id,prepareBody(card.body,card.source?.text===card.body))
    }
    if([...plans.values()].some(p=>p.hasMath)){
      await mathFonts()
      if(study!==id)return
    }
    model=data
    releaseImages(new Set(data.cards.filter(c=>c.image).map(c=>c.image.id)))
    $('undoCard').disabled=!data.canUndo
    $('redoCard').disabled=!data.canRedo
    $('cover').hidden=!!data.cards.length
    $('outlineToggle').hidden=!data.cards.length
    $('branchTools').hidden=!data.cards.length
    if(!data.cards.length&&!outline.hidden)$('outlineToggle').click()
    const running=new Map()
    for(const n of nodes){
      if(n.demo?.running)running.set(n.id,n)
      else n.stopDemo?.()
    }
    if(!running.size)cardLayer.replaceChildren()
    else for(const n of nodes){
      if(!running.has(n.id))n.el.remove()
      n.switch?.remove()
    }
    $('edges').replaceChildren()
    outline.replaceChildren()
    const byId=new Map()
    nodes=data.cards.map(card=>{
      const node={...card,originX:card.x,originY:card.y,kids:[]}
      const source=card.source||sources?.get(card.id)
      if(source?.doc){node.doc=source.doc;node.rects=source.rects}
      byId.set(card.id,node)
      return node
    })
    const roots=[]
    for(const n of nodes){
      n.up=byId.get(n.parent)
      if(n.up)n.up.kids.push(n)
      else roots.push(n)
    }
    const target=byId.get(data.focusId)
    if(!preserve)for(let p=target?.up;p;p=p.up)closed().delete(p.id)
    function build(n,depth){
      n.ink=colors[n.color]
      const button=n.el=make(cardLayer,n.demoHtml?'div':'button','card note')
      if(!n.up)button.classList.add('rootNote')
      button.onpointerdown=e=>startMove(e,n)
      button.dataset.id=n.id
      button.style.setProperty('--ink',n.ink)
      if(n.title.trim())make(button,'b','noteHeading',n.title)
      const old=running.get(n.id)
      renderContent(n,plans.get(n.id),old)
      if(old&&old.demoHtml===n.demoHtml)running.delete(n.id)
      if(n.doc){
        button.classList.add('excerptNote')
        const first=n.rects[0][0],last=n.rects.at(-1)[0]
        const name=n.source?bookName(n.doc):String(n.doc).padStart(2,'0')
        const ref=make(button,'small','sourceRef','↗  '+name+'   ·   p. '+first+(last!==first?'–'+last:''))
        ref.title='定位 PDF 原文 · '+name
        button.title=n.source?.text||n.body
      }
      find.decorate(n)
      const grip=make(button,'i','widthGrip')
      grip.title='拖动调整宽度 · 右键卡片可恢复自动宽度'
      grip.onpointerdown=e=>startWidth(e,n,grip)
      grip.onclick=grip.ondblclick=e=>{e.stopPropagation();e.preventDefault()}
      if(!n.title.trim()&&!n.image&&!n.demoHtml)button.classList.add('commentOnly')
      button.onclick=e=>{
        e.stopPropagation()
        if(!draft&&!pending&&!links.choose(n)){ hideTools();select(n); if(n.doc&&e.detail<2)visit(n) }
      }
      button.ondblclick=e=>{
        e.stopPropagation()
        if(!draft&&!pending)edit(n,e.target.closest('.noteHeading')?'title':'body')
      }
      n.row=make(outline,'div','')
      n.row.style.paddingLeft=Math.min(155,depth*14)+'px'
      if(n.kids.length){
        n.switch=make(cardLayer,'button','switch noteSwitch')
        n.switch.style.setProperty('--ink',n.ink)
        n.chevron=make(n.row,'button','chevron')
        n.switch.dataset.branch=n.chevron.dataset.branch=n.id
        n.chevron.onclick=n.switch.onclick=()=>toggle(n)
      }
      n.label=make(n.row,'button','label',n.title.trim()||n.body.trim().split('\n')[0]||(n.image?'图片 '+n.image.width+' × '+n.image.height:n.demoHtml?'交互演示':''))
      n.label.onclick=()=>{ if(!draft&&!links.choose(n)){ hideTools();select(n);if(n.doc)visit(n);center(n) } }
      if(n.up){
        n.path=document.createElementNS('http://www.w3.org/2000/svg','path')
        n.path.setAttribute('fill','none')
        n.path.setAttribute('stroke','color-mix(in srgb,'+n.ink+' 60%,#73849e)')
        $('edges').append(n.path)
      }
      for(const child of n.kids)build(child,depth+1)
    }
    for(const node of roots)build(node,0)
    links.rebuild(byId)
    for(const old of running.values()){old.stopDemo();old.el.remove()}
    sizeCards(nodes)
    for(const [id,plan] of plans){
      if(!plan.hasMath)continue
      const card=byId.get(id).el
      fitMath(card.querySelector('.noteText'),card)
    }
    for(const n of nodes){
      const r=n.el.getBoundingClientRect()
      n.w=r.width;n.h=r.height
    }
    markCut()
    find.refresh()
    select(target)
    reflow()
    if(target&&!preserve)ensureVisible(target)
    cardLayer.dataset.ready=study
    syncExcerpts()
  }
  function ensureVisible(n){
    const v=getView()
    const r=n.culled?{left:v.dx+n.x*v.z,right:v.dx+(n.x+n.w)*v.z,top:v.top+v.dy+n.y*v.z,bottom:v.top+v.dy+(n.y+n.h)*v.z}:n.el.getBoundingClientRect()
    const shift=(a,b,lo,hi)=>a<lo || b-a>hi-lo ? lo-a : b>hi ? hi-b : 0
    const x=shift(r.left,r.right,v.left+28,v.right-35)
    const y=shift(r.top,r.bottom,v.top+64,innerHeight-42)
    if(x||y)pan(x,y)
  }
  function hideTools(){
    menu.hidden=quick.hidden=true
    menuAnchor=null
  }
  function screen(x,y){
    const v=getView()
    return {x:v.dx+x*v.z,y:v.top+v.dy+y*v.z}
  }
  function point(clientX,clientY){
    const v=getView()
    return {x:(clientX-v.dx)/v.z,y:(clientY-v.top-v.dy)/v.z}
  }
  function position(){
    if(!study)return
    links.position()
    const view=getView()
    if(menuAnchor){
      const n=menuAnchor.node
      const target=n?n.el.getBoundingClientRect():null
      const anchor=n?{x:target.left+target.width/2,y:target.top}:screen(menuAnchor.x,menuAnchor.y)
      const minX=Math.min(view.left+8,innerWidth-menu.offsetWidth-8)
      const x=clamp(anchor.x-menu.offsetWidth/2,minX,Math.max(minX,view.right-menu.offsetWidth-8))
      const above=anchor.y-menu.offsetHeight-11
      const below=above<view.top+4
      const y=below?(target?.bottom??anchor.y)+22:above
      menu.classList.toggle('below',below)
      menu.style.left=x+'px'
      menu.style.top=clamp(y,view.top+4,innerHeight-menu.offsetHeight-8)+'px'
      menu.style.setProperty('--tip',clamp(anchor.x-x,16,menu.offsetWidth-16)+'px')
      if(n&&!group.size){
        quick.style.left=clamp(target.left+8,view.left+4,view.right-62)+'px'
        quick.style.top=(target.bottom-10)+'px'
        quick.hidden=target.bottom>innerHeight-15 || target.bottom<view.top
      }
    }
    if(draft){
      const anchor=screen(draft.x,draft.y)
      const preferred=(preview?.w||width)*view.z
      const w=demoPanel.hidden?clamp(preferred,mathPanel.hidden&&mathOptions.hidden?302:336,Math.min(800,Math.max(440,view.right-view.left-16),innerWidth-18)):Math.min(576,innerWidth-18)
      editor.style.width=w+'px'
      const start=Math.min(view.left+7,innerWidth-w-8)
      editor.style.left=clamp(anchor.x,start,Math.max(start,view.right-w-8))+'px'
      editor.style.top=clamp(anchor.y,view.top+10,innerHeight-editor.offsetHeight-10)+'px'
    }
  }
  function tool(id,text,handler,hint){
    const button=make(menu,'button','',text)
    button.id=id
    if(hint)button.title=hint
    button.onclick=handler
    return button
  }
  function selection(){
    const chosen=group.size?group:new Set([focus()].filter(Boolean))
    return [...chosen].filter(n=>{
      for(let p=n.up;p;p=p.up)if(chosen.has(p))return false
      return true
    })
  }
  let cutting=null
  function markCut(){
    for(const n of nodes)n.el.classList.toggle('cutPending',cutting?.study===study&&cutting.ids.has(n.id))
  }
  function clearCut(){cutting=null;markCut()}
  function checkClipboard(){
    const cut=cutting
    if(cut)api.cutActive().then(active=>{if(!active&&cut===cutting)clearCut()}).catch(()=>{})
  }
  window.addEventListener('focus',checkClipboard)
  function copyCards(cut=false){
    const roots=selection()
    if(!roots.length)return
    if(cut&&roots.length>50)return notify('一次最多剪切 50 个分支')
    hideTools()
    const id=study,ids=roots.map(n=>n.id)
    const offsets=cut?roots.map(n=>({x:n.x-roots[0].x,y:n.y-roots[0].y})):null
    const all=roots.slice()
    for(const n of all)all.push(...n.kids)
    api.copyCards(id,ids,offsets).then(count=>{
      cutting=cut?{study:id,ids:new Set(all.map(n=>n.id))}:null
      markCut()
      notify(cut?'已剪切 '+count+' 张，粘贴后移动 · Esc 取消':'已复制 '+count+' 张卡片，移到空白处粘贴')
    }).catch(e=>notify(e.message))
  }
  function deleteCards(){
    const roots=selection()
    if(!roots.length)return
    if(roots.length>50)return notify('一次最多删除 50 个分支，请分批选择')
    hideTools()
    const all=roots.slice()
    for(const n of all)all.push(...n.kids)
    $('deleteSummary').textContent='将删除 '+roots.length+' 张卡片'+(all.length>roots.length?'及其 '+(all.length-roots.length)+' 张下级卡片':'')+'，共 '+all.length+' 张。可在本次使用中撤销。'
    $('deleteNote').showModal()
    $('confirmDelete').onclick=()=>{
      $('deleteNote').close()
      command(roots.length===1?{type:'delete',id:roots[0].id}:{type:'deleteSelection',ids:roots.map(n=>n.id)})
    }
  }
  function tools(n,mode='main'){
    menuAnchor={node:n}
    menu.replaceChildren()
    menu.hidden=false
    if(mode==='add'){
      for(const [id,label,rel] of [['addChild','新子卡片','child'],['addSibling','新同级卡片','sibling'],['addParent','新上级卡片','parent']]){
        tool(id,label,()=>create(rel,n))
      }
    }else if(mode==='width'){
      tool('autoWidth','恢复自动',()=>saveWidth(n,null),'按内容自动计算宽度').disabled=n.width==null
      for(const [key,label,value] of [['narrow','窄',244],['normal','标准',standardWidth],['wide','宽',580]]){
        const w=Math.max(minWidth(n),value)
        tool(key+'Width',label,()=>saveWidth(n,w),w+' px')
      }
      const input=make(menu,'input','widthInput')
      input.type='number'
      input.min=minWidth(n)
      input.max=maxWidth
      input.value=Math.round(n.w)
      input.setAttribute('aria-label','卡片宽度（像素）')
      const apply=()=>{
        if(!input.value||!input.checkValidity()){
          notify('请输入 '+minWidth(n)+' 至 '+maxWidth+' 的整数')
          input.focus();input.select()
        }else saveWidth(n,Number(input.value))
      }
      input.onkeydown=e=>{
        if(e.key==='Enter'){e.preventDefault();apply()}
        if(e.key==='Escape'){e.preventDefault();hideTools()}
      }
      tool('applyWidth','确定',apply)
      input.focus({preventScroll:true})
      input.select()
    }else if(mode==='color'){
      colors.forEach((color,i)=>{
        const swatch=tool('color'+i,n.color===i?'✓':'',()=>{
          hideTools()
          command({type:'edit',id:n.id,title:n.title,body:n.body,color:i,demoHtml:n.demoHtml})
        },names[i])
        swatch.style.background=color
        swatch.className='swatch'
        swatch.setAttribute('aria-label',names[i])
      })
    }else{
      tool('moreCards','＋',()=>tools(n,'add'),'添加关联卡片')
      tool('editNote','编辑',()=>edit(n))
      if(n.image)tool('viewImage','查看原图',()=>{hideTools();viewer.open(n.el)})
      tool('noteColor','颜色',()=>tools(n,'color'))
      tool('cardWidth','宽度',()=>tools(n,'width'),(n.width?'手动 ':'自动 ')+Math.round(n.w)+' px')
      tool('tagCard','标签',()=>edit(n,'tags'))
      tool('connectCard','链接',()=>{hideTools();find.close();links.begin(n)},'选择另一张卡片，建立单向或双向跳转')
      tool('copyCards','复制',()=>copyCards(),shortcutLabel('copy'))
      tool('cutCards','剪切',()=>copyCards(true),shortcutLabel('cut'))
      if(cutting?.study===study&&!cutting.ids.has(n.id))
        tool('pasteChild','粘贴为子卡',()=>pasteImage({parentId:n.id},null,true))
      tool('deleteCard','删除',deleteCards,shortcutLabel('delete'))
    }
    position()
  }
  $('keepNote').onclick=()=>$('deleteNote').close()
  const map=$('map')
  const box=make(map,'div','')
  box.id='selectionBox'
  box.hidden=true
  const detachZone=make(map,'div','dropZone','独立')
  const marker=make(map,'div','dropMarker')
  const hint=make(map,'div','dropHint')
  detachZone.hidden=marker.hidden=hint.hidden=true
  hint.setAttribute('role','status')
  const hints={child:'成为子卡片',before:'插入上方',after:'插入下方',detach:'独立',invalid:'不能移到自己的下级',stay:'保持原位'}
  let move=null, suppressClick=false
  const widthBadge=make(map,'div','widthBadge')
  widthBadge.hidden=true
  function previewWidth(n,value){
    const width=setCardWidth(n,value)
    const text=n.el.querySelector('.noteText')
    if(text?.querySelector('.katex'))fitMath(text,n.el)
    n.w=width
    n.h=n.el.getBoundingClientRect().height/getView().z
    reflow()
  }
  function saveWidth(n,value){
    hideTools()
    if((n.width??null)===value)return
    command({type:'edit',id:n.id,width:value}).then(saved=>{
      if(!saved&&n.el.isConnected)previewWidth(n,n.width)
    })
  }
  function startWidth(e,n,grip){
    if(e.button!==0||move||draft||pending||links.picking()||document.body.inert)return
    e.preventDefault()
    e.stopPropagation()
    hideTools()
    select(n)
    move={resize:true,id:e.pointerId,node:n,hit:grip,x:e.clientX,zoom:getView().z,start:n.w}
    if(e.isTrusted)grip.setPointerCapture(e.pointerId)
    map.classList.add('resizingNote')
    n.el.classList.add('resizing')
    updateWidth(move,e)
  }
  function updateWidth(m,e){
    const n=m.node,delta=e.clientX-m.x
    const width=clamp(Math.round(m.start+delta/m.zoom),minWidth(n),maxWidth)
    if(Math.abs(delta)>=2)m.changed=true
    if(m.changed&&width!==n.w)previewWidth(n,width)
    widthBadge.hidden=false
    widthBadge.textContent=Math.round(n.w)+' px'
    const view=getView()
    widthBadge.style.left=clamp(e.clientX+13,view.left+4,view.right-85)+'px'
    widthBadge.style.top=clamp(e.clientY-39,view.top+5,innerHeight-36)+'px'
  }
  function endWidth(m,e,commit){
    if(commit)updateWidth(m,e)
    if(m.hit.hasPointerCapture(m.id))m.hit.releasePointerCapture(m.id)
    map.classList.remove('resizingNote')
    m.node.el.classList.remove('resizing')
    widthBadge.hidden=true
    suppressClick=true
    if(!m.changed)return
    if(!commit||m.start===m.node.w)previewWidth(m.node,m.node.width)
    else saveWidth(m.node,m.node.w)
  }
  function startBox(e){
    if(!study||move||draft||pending||links.picking())return
    move={box:true,id:e.pointerId,x:e.clientX,y:e.clientY,previous:group,focus:current()}
    select(null)
    hideTools()
    if(e.isTrusted)map.setPointerCapture(e.pointerId)
  }
  function drawBox(m,e){
    if(box.hidden && Math.hypot(m.x-e.clientX,m.y-e.clientY)<4)return
    const v=getView()
    const x=clamp(e.clientX,v.left,v.right),y=clamp(e.clientY,v.top,innerHeight)
    const left=Math.min(m.x,x),top=Math.min(m.y,y),right=Math.max(m.x,x),bottom=Math.max(m.y,y)
    box.hidden=false
    Object.assign(box.style,{left:left+'px',top:top+'px',width:right-left+'px',height:bottom-top+'px'})
    const a=point(left,top),b=point(right,bottom)
    const hits=new Set()
    for(const n of visible){
      if(n.x<b.x&&n.y<b.y&&n.x+n.w>a.x&&n.y+n.h>a.y)hits.add(n)
    }
    markGroup(hits)
  }
  function startMove(e,n){
    if(e.button!==0 || move || draft || pending || links.picking() || document.body.inert || !dragRootsEnabled())return
    move={node:n,hit:n.el,selection:group.has(n)?group:new Set([n]),id:e.pointerId,x:e.clientX,y:e.clientY,zoom:getView().z,parts:null}
  }
  function offsetBranch(m,dx,dy){
    // Individual translate is in screen pixels, independent of each card's
    // CSS scale. All descendants, fold switches and SVG paths move together.
    for(const part of m.parts)part.style.translate=dx+'px '+dy+'px'
    links.position(m.moving,dx,dy)
  }
  function candidateAt(m,e){
    const v=getView(), x=e.clientX, y=e.clientY
    if(x<v.left||x>=v.right||y<v.top||y>=innerHeight)return {kind:'outside'}
    if(!detachZone.hidden){
      const r=detachZone.getBoundingClientRect()
      if(x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom)return {kind:'detach',zone:true}
    }
    const p=point(x,y)
    return dropCandidate(m,p.x,p.y,m.zoom,e.altKey)
  }
  function previewDrop(m,e){
    const v=getView(), {kind,target,zone}=candidateAt(m,e)
    map.classList.toggle('placingBranch',!!target&&kind!=='stay')
    detachZone.classList.toggle('ready',!!zone)
    hint.hidden=!hints[kind]||!!zone
    marker.hidden=!target||kind==='stay'
    if(!hint.hidden){
      if(hint.dataset.drop!==kind){
        hint.textContent=hints[kind]
        hint.dataset.drop=kind
      }
      const x=clamp(e.clientX-hint.offsetWidth/2,v.left+6,v.right-hint.offsetWidth-6)
      const top=target?screen(target.x,target.y).y:e.clientY
      const bottom=target?top+target.h*v.z:e.clientY
      const y=top>v.top+49?top-45:bottom<innerHeight-50?bottom+14:Math.max(v.top+4,e.clientY-46)
      Object.assign(hint.style,{left:x+'px',top:y+'px'})
    }
    if(!marker.hidden){
      const p=screen(target.x,target.y)
      const line=kind==='before'||kind==='after'
      const top=kind==='before'?p.y-5:kind==='after'?p.y+target.h*v.z+3:p.y-3
      marker.dataset.drop=kind
      Object.assign(marker.style,{left:p.x-3+'px',top:top+'px',width:target.w*v.z+6+'px',
        height:line?'3px':target.h*v.z+6+'px'})
    }
  }
  function trackMove(e){
    const m=move
    if(!m||e.pointerId!==m.id)return
    if(m.resize)return updateWidth(m,e)
    if(m.box)return drawBox(m,e)
    const dx=e.clientX-m.x,dy=e.clientY-m.y
    if(!m.parts){
      if(Math.hypot(dx,dy)<4)return
      if(e.isTrusted)m.hit.setPointerCapture(m.id)
      hideTools()
      if(group.size&&group!==m.selection)markGroup(new Set())
      Object.assign(m,dragTargets(visible,m.selection))
      while(!m.roots.has(m.node))m.node=m.node.up
      const linked=[...m.roots].filter(n=>n.up)
      m.grouped=m.roots.size>1&&!linked.length
      m.parts=[...m.moving].flatMap(n=>[n.el,n.switch,m.roots.has(n)?null:n.path]).filter(Boolean)
      if(linked.length){
        for(const n of linked)n.path.style.visibility='hidden'
        detachZone.style.right=innerWidth-getView().right+18+'px'
        detachZone.hidden=false
      }
      for(const part of m.parts)part.classList.add('movingBranch')
      map.classList.add('movingRoot')
    }
    e.preventDefault()
    m.lastPointer={clientX:e.clientX,clientY:e.clientY}
    offsetBranch(m,dx,dy)
    previewDrop(m,e)
  }
  function clearMove(m){
    links.position()
    detachZone.hidden=marker.hidden=hint.hidden=true
    for(const n of m.roots)if(n.path)n.path.style.visibility=''
    map.classList.remove('movingRoot','placingBranch')
    for(const part of m.parts){
      part.classList.remove('movingBranch')
      part.style.translate=''
    }
  }
  function endMove(e,commit){
    const m=move
    if(!m || (e && e.pointerId!==m.id))return
    move=null
    if(m.resize)return endWidth(m,e,commit)
    if(m.box){
      if(commit)drawBox(m,e)
      suppressClick=!box.hidden
      box.hidden=true
      if(map.hasPointerCapture(m.id))map.releasePointerCapture(m.id)
      if(!commit){select(m.focus);markGroup(m.previous)}
      return
    }
    if(!m.parts)return
    suppressClick=true
    if(m.hit.hasPointerCapture(m.id))m.hit.releasePointerCapture(m.id)
    if(!commit){clearMove(m);return}
    // Pointer capture may finish over the PDF or a sidebar. Those surfaces
    // are not drop targets and should never hide a whole branch on release.
    const drop=candidateAt(m,e)
    if(drop.kind==='outside'||drop.kind==='stay'||drop.kind==='invalid'){
      clearMove(m)
      return
    }
    const dx=e.clientX-m.x,dy=e.clientY-m.y
    if(!dx&&!dy){clearMove(m);return}
    offsetBranch(m,dx,dy)
    const n=m.node
    const x=n.x+dx/m.zoom,y=n.y+dy/m.zoom
    const action=drop.kind==='free'?planMove(nodes,closed(),n,x,y,m.roots)
      :m.roots.size>1?selectionDrop(m.roots,drop,dx/m.zoom,dy/m.zoom):dropAction(n,drop,x,y)
    if(!action){clearMove(m);return}
    if(action.operations?.length>50){clearMove(m);notify('一次最多调整 50 个分支，请分批拖动');return}
    marker.hidden=hint.hidden=detachZone.hidden=true
    command(action).then(saved=>{
      if(!saved||m.selection.size<2)return
      const ids=new Set([...m.selection].map(n=>n.id))
      select(null)
      markGroup(new Set(visible.filter(n=>ids.has(n.id))))
    }).finally(()=>clearMove(m))
  }
  function cancelMove(){endMove(null,false)}
  function startWheelPan(){
    // A press arms a box or a card move before the pointer has actually
    // travelled. Let the wheel claim that press, but never interrupt a drag.
    if(move?.resize||move?.parts||!box.hidden)return false
    if(move)cancelMove()
    suppressClick=true
    return true
  }
  document.addEventListener('pointermove',trackMove,true)
  document.addEventListener('pointerup',e=>endMove(e,true),true)
  document.addEventListener('pointercancel',e=>endMove(e,false),true)
  document.addEventListener('lostpointercapture',e=>endMove(e,false),true)
  window.addEventListener('blur',cancelMove)
  function ignoreDragClick(e){
    if(!suppressClick||e.detail===0)return
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  map.addEventListener('click',ignoreDragClick,true)
  map.addEventListener('dblclick',ignoreDragClick,true)
  document.addEventListener('keydown',e=>{
    if(!move)return
    if(e.key==='Alt'&&move.lastPointer)previewDrop(move,{...move.lastPointer,altKey:true})
    if(e.key==='Escape')cancelMove()
    e.preventDefault()
    e.stopImmediatePropagation()
  },true)
  document.addEventListener('keyup',e=>{
    if(e.key==='Alt'&&move?.lastPointer)previewDrop(move,{...move.lastPointer,altKey:false})
  },true)
  map.addEventListener('pointermove',e=>{pointer={x:e.clientX,y:e.clientY}})
  map.addEventListener('pointerleave',()=>{pointer=null})
  function pasteSpot(){
    if(menuAnchor&&!menuAnchor.node)return {...menuAnchor}
    const v=getView()
    if(pointer && pointer.x>=v.left && pointer.x<v.right && pointer.y>=v.top && pointer.y<innerHeight)
      return point(pointer.x,pointer.y)
    return point((v.left+v.right)/2,(v.top+innerHeight)/2)
  }
  function pasteAllowed(e){
    return study&&!move&&!pending&&!draft&&!composing&&!e.isComposing&&!document.body.inert&&
      !document.querySelector('dialog[open],#catalog:not([hidden]),#fileMenu:not([hidden]),#branchMenu:not([hidden])')&&
      !e.target.closest?.('input,textarea,select,[contenteditable=true]')
  }
  function pasteImage(at,file=null,detectDemo=false){
    if(!study||draft||pending)return
    if(file&&file.size>32*1024*1024){notify('图片不能超过 32 MB');return}
    const id=study
    hideTools()
    pasting=true
    pending=Promise.resolve().then(async()=>{
      if(detectDemo){
        const cards=await api.pasteCards(id,at)
        if(study!==id)return false
        clearCut()
        if(cards){
          await render(cards)
          if(cards.pasted.length>1){
            const ids=new Set(cards.pasted)
            select(null)
            markGroup(new Set(visible.filter(n=>ids.has(n.id))))
          }
          window.dispatchEvent(new Event('study-image-saved'))
          return true
        }
        if(at.parentId){notify('剪贴板已变化，原卡已保留');return false}
        const source=await api.clipboardDemo(id)
        if(study!==id)return false
        if(source){
          pending=null
          pasteText(source,at)
          return true
        }
      }
      const bytes=file?new Uint8Array(await file.arrayBuffer()):null
      if(study!==id)return false
      const data=await api.pasteImage(id,bytes,at)
      if(study!==id)return false
      await render(data)
      window.dispatchEvent(new Event('study-image-saved'))
      return true
    }).catch(error=>{checkClipboard();notify(error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/,''));return false})
      .finally(()=>{pending=null;pasting=false})
    return pending
  }
  function pasteText(text,at){
    if(looksLikeDemo(text)){
      create('root',null,at,true)
      setCode(unwrapDemo(text))
      return
    }
    create('root',null,at)
    body.value=text
    body.dispatchEvent(new Event('input',{bubbles:true}))
    body.focus()
  }
  document.addEventListener('paste',e=>{
    const text=e.clipboardData?.getData('text/plain')||''
    if(draft&&!pending&&!demoToggle.hidden){
      if(e.target===body&&!demo.value.trim()&&looksLikeDemo(text)){
        e.preventDefault()
        setCode(unwrapDemo(text))
      }else if(e.target===demo&&unwrapDemo(text)!==text){
        e.preventDefault()
        demo.setRangeText(unwrapDemo(text),demo.selectionStart,demo.selectionEnd,'end')
        resizeField()
      }
      return
    }
    if(!pasteAllowed(e))return
    if(looksLikeDemo(text)){
      e.preventDefault()
      create('root',null,pasteSpot(),true)
      setCode(unwrapDemo(text))
      return
    }
    const file=[...e.clipboardData?.files||[]].find(f=>/^image\/(png|jpeg)$/i.test(f.type))
    if(file){e.preventDefault();pasteImage(pasteSpot(),file)}
    else if(text.trim()){e.preventDefault();pasteText(text,pasteSpot())}
  })
  const importImage=$('importImage')
  let destination
  importImage.onchange=()=>{
    const file=importImage.files[0]
    importImage.value=''
    if(!file||destination?.study!==study)return
    if(!/^image\/(png|jpeg)$/i.test(file.type)){notify('请选择 PNG 或 JPEG 图片');return}
    pasteImage(destination.at,file)
  }
  function blank(e,direct=false){
    if(!study||draft||pending)return
    select(null)
    hideTools()
    const at=point(e.clientX,e.clientY)
    if(direct)return create('root',null,at)
    menuAnchor=at
    menu.replaceChildren()
    tool('blankCreate','新建笔记',()=>create('root',null,at),'Markdown 和 LaTeX')
    tool('blankImage','插入图片',()=>{hideTools();destination={study,at};importImage.click()},'选择 PNG 或 JPEG')
    tool('blankDemo','交互演示',()=>create('root',null,at,true))
    tool('pasteImage','粘贴',()=>pasteImage(at,null,true),shortcutLabel('paste'))
    if(nodes.length)tool('fitNotes','缩放至合适大小',()=>{hideTools();fit()})
    menu.hidden=false
    position()
  }
  const widthActions={widthWidest:'按最宽',widthDefault:'标准宽度',widthNarrowest:'按最窄'}
  const alignActions=['alignLeft','alignRight','alignUp','alignDown']
  function alignRoots(key){
    if(pending||draft||move||pasting||links.picking())return
    hideTools()
    const roots=[...group].filter(n=>!n.up)
    if(roots.length<2)return notify('请框选至少两张没有上级的根卡片')
    const action=planAlignment(nodes,closed(),roots,key)
    if(!action)return notify('所选根卡片在这个方向已没有移动空间')
    command(action)
  }
  function matchGroupWidth(key){
    if(!group.size||pending||draft||move||pasting||links.picking())return
    hideTools()
    const width=key==='auto'?null:groupWidths(group)[key]
    const cards=[...group]
    if(cards.every(n=>(n.width??null)===width)){
      notify(width==null?'所选卡片已是自动宽度':'所选卡片已是 '+width+' px')
      return
    }
    command({type:'widthSelection',ids:cards.map(n=>n.id),width}).then(saved=>{
      if(saved)notify(cards.length+' 张卡片'+(width==null?'已恢复自动宽度':'已统一为 '+width+' px'))
    })
  }
  function context(e,hit){
    if(draft||pending)return
    links.cancel()
    const id=hit?.dataset.id
    const node=visible.find(n=>n.id===id)
    if(node&&group.has(node)){
      menuAnchor={node}
      menu.replaceChildren()
      menu.hidden=false
      tool('copyCards','复制所选',()=>copyCards())
      tool('cutCards','剪切所选',()=>copyCards(true))
      const widths=groupWidths(group)
      for(const [key,label] of Object.entries(widthActions)){
        tool(key,label,()=>matchGroupWidth(key),'统一到 '+widths[key]+' px · '+shortcutLabel(key))
      }
      tool('widthAuto','恢复自动',()=>matchGroupWidth('auto'),'每张卡片按自己的内容计算宽度')
        .disabled=![...group].some(n=>n.width!=null)
      tool('deleteCard','删除所选',deleteCards)
      position()
    }
    else if(node){select(node);tools(node)}
    else if(!e.target.closest('button'))blank(e)
  }
  function create(relation,n,at,asDemo=false){
    if(!study||draft||pending)return
    let x,y
    if(relation==='root'){
      const v=getView()
      const spot=at||point((v.left+v.right)/2,(innerHeight+v.top)/2)
      x=spot.x-(asDemo?452:width)/2;y=spot.y-(asDemo?165:24)
    }else if(relation==='child'){
      x=n.x+n.w+76
      const last=n.kids.at(-1)
      y=last&&!closed().has(n.id)?last.y+last.h+16:n.y
    }else{
      x=n.x;y=n.y+(relation==='sibling'?n.h+24:0)
    }
    start({type:'create',relation,targetId:n?.id||null,x,y,title:'',body:'',color:0},asDemo?'demo':'body')
  }
  function edit(n,part='body'){
    select(n)
    start({type:'edit',id:n.id,title:n.title,body:n.body,x:n.x,y:n.y,color:n.color,demoHtml:n.demoHtml,tags:n.tags},part)
  }
  function showCode(open){
    demoPanel.hidden=!open
    demoToggle.setAttribute('aria-expanded',String(open))
  }
  function setCode(source){
    showCode(true)
    demo.value=source
    resizeField()
    demo.focus()
  }
  demoToggle.onclick=()=>{
    showCode(demoPanel.hidden)
    resizeField()
    if(!demoPanel.hidden)demo.focus()
  }
  $('demoSample').onclick=()=>{
    if(!demo.value.trim())setCode(sampleDemo)
  }
  const mathOptions=$('mathOptions'), mathPanel=$('mathPanel'), mathPreview=$('mathPreview')
  let previewTimer,previewOff=false
  $('previewToggle').onclick=()=>{
    previewOff=!previewOff
    $('previewToggle').setAttribute('aria-pressed',String(!previewOff))
    updatePreview()
    body.focus()
  }
  function formatText(before,after,sample){
    const a=body.selectionStart,b=body.selectionEnd
    const value=body.value.slice(a,b)||sample
    body.setRangeText(before+value+after,a,b,'end')
    body.focus()
    body.setSelectionRange(a+before.length,a+before.length+value.length)
    body.dispatchEvent(new Event('input',{bubbles:true}))
  }
  $('formatBold').onclick=()=>formatText('**','**','重点')
  $('formatList').onclick=()=>formatText(body.selectionStart?'\n- ':'- ','','要点')
  $('formatTable').onclick=()=>formatText((body.selectionStart?'\n\n':'')+'| ',' | 说明 |\n| --- | --- |\n| 示例 | 内容 |\n','项目')
  function options(open){
    mathOptions.hidden=!open
    $('mathToggle').setAttribute('aria-expanded',String(open))
  }
  $('mathToggle').onclick=()=>{
    options(mathOptions.hidden)
    resizeField()
    body.focus({preventScroll:true})
  }
  function insertFormula(block){
    const from=body.selectionStart,to=body.selectionEnd
    const selection=body.value.slice(from,to)
    const sample=selection.trim()||(block?'\\frac{a}{b}':'x^2')
    const marker=block?'$$':'$'
    const leading=selection.slice(0,selection.length-selection.trimStart().length)
    const trailing=selection.trim()?selection.slice(selection.trimEnd().length):''
    const start=from+leading.length+marker.length
    body.setRangeText(leading+marker+sample+marker+trailing,from,to,'end')
    options(false)
    body.focus({preventScroll:true})
    body.setSelectionRange(start,start+sample.length)
    body.dispatchEvent(new Event('input',{bubbles:true}))
  }
  $('insertInline').onclick=()=>insertFormula(false)
  $('insertBlock').onclick=()=>insertFormula(true)
  async function updatePreview(){
    const source=body.value, editing=draft
    const plan=prepareBody(source,preview?.node.source?.text===source)
    const visible=(plan.hasMath||!!plan.tokens)&&!previewOff
    if(visible&&plan.hasMath)await mathFonts()
    if(!editing || editing!==draft || source!==body.value || previewOff&&visible)return
    if(!visible && mathPanel.hidden)return
    mathPanel.hidden=!visible
    if(!visible)mathPreview.replaceChildren()
    const errors=visible?showBody(mathPreview,plan):0
    $('mathCaption').textContent=(plan.tokens?'Markdown 预览':'公式预览')+(errors?' · 标红部分将保留原文':'')
    $('mathCaption').classList.toggle('tooLong',!!errors)
    resizeField(true)
    if(visible && body.selectionEnd===source.length)mathPreview.scrollTop=mathPreview.scrollHeight
  }
  function resizeField(refreshMath=false){
    position()
    if(refreshMath && !mathPanel.hidden)fitMath(mathPreview)
    body.style.height='auto'
    const cap=demoPanel.hidden?(mathPanel.hidden ? .45 : .33):.14
    demoToggle.classList.toggle('attached',!!demo.value.trim())
    $('demoSample').disabled=!!demo.value.trim()
    body.style.height=Math.min(Math.max(68,body.scrollHeight+2),innerHeight*cap)+'px'
    const length=[...title.value].length
    $('noteCount').textContent=length?length+' / 250':shortcutLabel('save')
    $('noteCount').classList.toggle('tooLong',length>250)
    $('noteError').textContent=''
    if(preview){
      const {node}=preview
      const z=getView().z
      node.h=Math.max(preview.h,(editor.offsetHeight+5)/z)
      node.w=Math.max(preview.w,editor.offsetWidth/z)
      reflow()
      draft.x=node.x
      draft.y=node.y
    }
    position()
  }
  function start(action,part){
    links.cancel()
    hideTools()
    find.close()
    find.start(action.tags)
    draft=action
    previewOff=false
    $('previewToggle').setAttribute('aria-pressed','true')
    composing=false
    title.value=action.title
    body.value=action.body
    demo.value=action.demoHtml||''
    demoToggle.hidden=!!(action.id&&focus()?.image)
    showCode(part==='demo'||!!action.demoHtml)
    editor.style.setProperty('--tint',colors[action.color])
    editor.hidden=false
    options(false)
    mathPanel.hidden=true
    if(action.id){
      const node=focus()
      preview={node,h:node.h,w:node.w}
      node.el.classList.add('inEdit')
    }
    else if(!nodes.length)$('cover').hidden=true
    resizeField()
    if(action.body)updatePreview()
    const field=part==='title'?title:part==='demo'?demo:part==='tags'?$('noteTags'):body
    field.focus({preventScroll:true})
    field.setSelectionRange(field.value.length,field.value.length)
  }
  function cancel(){
    clearTimeout(previewTimer)
    mathPanel.hidden=true
    mathPreview.replaceChildren()
    draft=null
    find.reset()
    showCode(false)
    demo.value=''
    editor.hidden=true
    composing=false
    focus()?.el.classList.remove('inEdit')
    if(preview){
      const {node,h,w}=preview
      preview=null
      Object.assign(node,{h,w})
      reflow()
    }
    if(study)$('cover').hidden=!!nodes.length
  }
  const unchanged=()=>draft?.title===title.value&&draft?.body===body.value&&(draft?.demoHtml||'')===demo.value&&
    JSON.stringify(draft.tags||[])===JSON.stringify(find.value())
  const empty=()=>!title.value.trim()&&!body.value.trim()&&!demo.value.trim()
  const action=()=>({...draft,title:title.value,body:body.value,tags:find.value(),
    demoHtml:demo.value.trim()?unwrapDemo(demo.value):draft.demoHtml?'':undefined})
  // A local edit already has a committed snapshot. Reuse the existing scene
  // only if the saved delta is limited to text in the open note. History,
  // structural changes and external refreshes use the full render path.
  async function updateText(result,id){
    const n=current()
    if(!n||n.id!==id||result.focusId!==id||n.doc||n.image||n.demoHtml||n.culled||n.el.hidden||
      result.cards.length!==nodes.length||nodes.some(c=>c.links?.length))return false
    const saved=result.cards.find(c=>c.id===id)
    if(!saved||!saved.body.trim()||!n.body.trim()||!!saved.title.trim()!==!!n.title.trim()||
      saved.demoHtml||saved.image||saved.color!==n.color||saved.width!==n.width||
      JSON.stringify(saved.tags||[])!==JSON.stringify(n.tags||[]))return false
    // Compare persisted fields, not layout coordinates from the view.
    const old=model.cards
    for(let i=0;i<old.length;i++){
      const before=old[i],after=result.cards[i]
      if(before.id!==after.id)return false
      const expected=before.id===id?{...before,title:saved.title,body:saved.body}:before
      if(JSON.stringify(expected)!==JSON.stringify(after))return false
    }
    const plan=prepareBody(saved.body)
    if(plan.hasMath)await mathFonts()
    if(!n.el.isConnected)return false
    model=result
    $('undoCard').disabled=!result.canUndo
    $('redoCard').disabled=!result.canRedo
    n.title=saved.title
    n.body=saved.body
    if(n.title.trim())n.el.querySelector('.noteHeading').textContent=n.title
    n.label.textContent=n.title.trim()||n.body.trim().split('\n')[0]
    showBody(n.el.querySelector('.noteText'),plan,at=>toggleTask(n,at))
    sizeCards([n])
    find.refresh()
    previewWidth(n,n.width)
    ensureVisible(n)
    return true
  }
  function command(change){
    if(pending)return pending
    hideTools()
    const id=study
    const save=!!draft
    if(save)editor.inert=true
    pending=api.card(id,change).then(async result=>{
      if(study!==id)return false
      if(save){preview=null;cancel()}
      if(result.moved){
        model=result
        $('undoCard').disabled=!result.canUndo
        $('redoCard').disabled=!result.canRedo
        const positions=new Map(result.cards.map(c=>[c.id,c]))
        for(const n of nodes){
          if(n.up)continue
          const c=positions.get(n.id)
          Object.assign(n,{originX:c.x,originY:c.y,layer:c.layer})
        }
        select(nodes.find(n=>n.id===result.focusId))
        reflow()
        if(result.movedIds?.length>1){
          const ids=new Set(result.movedIds)
          markGroup(new Set(nodes.filter(n=>ids.has(n.id))))
        }
      }else if(result.widthIds){
        // Apply, undo and redo all preserve the exact visible marquee.
        const ids=new Set(result.widthIds)
        await render(result,true)
        markGroup(new Set(visible.filter(n=>ids.has(n.id))))
      }else if(result.arranged){
        await render({...result,focusId:selected},true)
        fit()
      }else if(change.type==='edit'&&'width' in change){
        // Keep the left edge anchored. A normal render could auto-pan the map
        // and replace an active demo frame when a wide card touches the edge.
        model=result
        $('undoCard').disabled=!result.canUndo
        $('redoCard').disabled=!result.canRedo
        const n=nodes.find(item=>item.id===change.id)
        n.width=change.width??undefined
        previewWidth(n,n.width)
      }else if(!(change.type==='edit'&&typeof change.body==='string'&&await updateText(result,change.id))&&study===id){
        await render(result)
      }
      return true
    }).catch(error=>{
      const message=error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'')
      if(draft)$('noteError').textContent=message
      else notify(message)
      return false
    }).finally(()=>{pending=null;editor.inert=false})
    return pending
  }
  function finish(explicit=false){
    cancelMove()
    if(pending)return pending
    if(!draft)return true
    if(composing)return false
    if(!explicit&&(unchanged()||draft.type==='create'&&empty())){cancel();return true}
    const tags=find.value()
    if(tags.length>20||tags.some(t=>[...t].length>32)){
      $('noteError').textContent='最多 20 个标签，每个不超过 32 字'
      return false
    }
    if(demo.value.length>120000){
      $('noteError').textContent='演示代码最多 120000 个字符'
      return false
    }
    if((empty()&&!preview?.node.image)||[...title.value].length>250){
      $('noteError').textContent=empty()?'请输入标题或正文':'标题不能超过 250 个字符'
      return false
    }
    if(unchanged()){cancel();return true}
    return command(action())
  }
  function canClose(){
    if(pasting){notify('正在粘贴，请稍后再关闭');return false}
    if(!draft||unchanged()||(draft.type==='create'&&empty()))return true
    if(!pending&&api.finishCard(study,action()))return true
    $('noteError').textContent='卡片尚未保存，请检查内容后再关闭'
    return false
  }
  editor.oninput=e=>{
    resizeField()
    if(e.target!==body)return
    clearTimeout(previewTimer)
    previewTimer=setTimeout(updatePreview,100)
  }
  editor.addEventListener('compositionstart',()=>{composing=true})
  editor.addEventListener('compositionend',()=>{composing=false})
  editor.onsubmit=e=>{e.preventDefault();finish(true)}
  $('cancelNote').onclick=cancel
  $('newCard').onclick=()=>create('root')
  $('quickChild').onclick=()=>create('child',focus())
  $('quickSibling').onclick=()=>create('sibling',focus())
  $('undoCard').onclick=()=>{if(!draft&&model?.canUndo)command({type:'undo'})}
  $('redoCard').onclick=()=>{if(!draft&&model?.canRedo)command({type:'redo'})}

  document.addEventListener('pointerdown',e=>{
    if(move){e.preventDefault();e.stopPropagation();return}
    suppressClick=false
    if(!study||e.target.closest('#noteEditor,#noteMenu,#quickAdd,#cardFind'))return
    hideTools()
    if(draft&&!pending){
      const consume=e.target.closest('#map,#outline,#noteTools')
      finish()
      if(consume){ e.preventDefault();e.stopPropagation() }
    }
  },true)
  document.addEventListener('keydown',e=>{
    if(!study||e.isComposing||composing||e.keyCode===229||pending||document.querySelector('dialog[open]'))return
    if(draft){
      if(e.target===body&&e.ctrlKey&&!e.shiftKey&&!e.altKey&&e.key.toLowerCase()==='b'){
        e.preventDefault();$('formatBold').click();return
      }
      if(e.key==='Escape'){ e.preventDefault();cancel() }
      if(matchesShortcut(e,'save')){e.preventDefault();finish(true)}
      else if(e.key==='Enter'&&e.target===title){e.preventDefault();body.focus()}
      return
    }
    const inFind=e.target.closest?.('#cardFind')
    if(matchesShortcut(e,'find')&&(inFind||pasteAllowed(e))){
      e.preventDefault()
      if(!e.repeat)$('findCard').click()
      return
    }
    if(inFind||e.target.closest?.('input,textarea,select,[contenteditable=true]'))return
    if(e.key==='Escape'&&!$('cardFind').hidden){find.close();return}
    if(e.key==='Escape'&&links.picking()){links.cancel();return}
    if(e.key==='Escape'&&cutting){clearCut();api.cancelCut();hideTools();notify('已取消剪切');return}
    if(pasteAllowed(e)&&(group.size||focus())&&!window.getSelection()?.toString()){
      for(const key of alignActions){
        if(!matchesShortcut(e,key))continue
        e.preventDefault()
        if(!e.repeat)alignRoots(key)
        return
      }
      if(group.size)for(const key of Object.keys(widthActions)){
        if(!matchesShortcut(e,key))continue
        e.preventDefault()
        if(!e.repeat)matchGroupWidth(key)
        return
      }
      if(matchesShortcut(e,'copy')){e.preventDefault();if(!e.repeat)copyCards();return}
      if(matchesShortcut(e,'cut')){e.preventDefault();if(!e.repeat)copyCards(true);return}
      if(matchesShortcut(e,'delete')){e.preventDefault();if(!e.repeat)deleteCards();return}
    }
    if(matchesShortcut(e,'paste')&&pasteAllowed(e)){
      e.preventDefault()
      if(!e.repeat)pasteImage(pasteSpot(),null,true)
      return
    }
    if(e.key==='Escape'){if(!nodes.some(n=>n.shrinkDemo?.())){hideTools();select(null)}return}
    for(const [id,button] of [['undo','undoCard'],['redo','redoCard'],['fit','fit'],['new','newCard']]){
      if(!matchesShortcut(e,id))continue
      e.preventDefault()
      if(!e.repeat||id==='undo'||id==='redo')$(button).click()
      return
    }
    if(matchesShortcut(e,'edit')&&focus()){
      e.preventDefault();edit(focus())
    }
    if(e.ctrlKey&&e.key.toLowerCase()==='v'&&pasteAllowed(e))e.preventDefault()
  })
  function excerpts(doc){
    return nodes.filter(n=>n.doc&&String(n.doc)===doc)
      .map(n=>({id:n.id,rects:n.rects,ink:n.ink,preset:!n.source}))
  }
  function locate(id){
    const node=nodes.find(n=>n.id===id)
    if(!node||draft||pending||move)return false
    links.cancel()
    jump(node)
    return true
  }
  async function excerpt(source,parentId,color){
    if(!study||pending||draft||move||links.picking())return false
    const parent=nodes.find(n=>n.id===parentId)
    if(parentId&&!parent){notify('目标卡片已变化，请重新选取');return false}
    const v=getView()
    const spot=point((v.left+v.right)/2,(innerHeight+v.top)/2)
    const saved=await command({type:'create',relation:parent?'child':'root',targetId:parentId,
      title:'',body:source.text,source,color,x:spot.x-122,y:spot.y-60})
    if(saved&&focus())jump(focus())
    return saved
  }
  function arrange(){
    if(!study||!nodes.length||draft||pending||move)return
    command({type:'arrange'})
  }
  async function refreshBatch(result){
    const first=!nodes.length
    hideTools()
    const focusId=!first&&result.cards.some(c=>c.id===selected)?selected:result.focusId
    await render({...result,focusId},true)
    if(result.cards.length&&(first||result.arranged))fit()
  }
  return {clear,load,position,focus,current,branch,levels,blank,startBox,context,hideTools,finish,canClose,
    excerpts,locate,excerpt,
    measuredWidth(id){return nodes.find(n=>n.id===id)?.w},
    arrange,refreshBatch,busy:()=>!!(pending||draft||move||pasting||composing||links.picking()),
    cancelMove,startWheelPan,dragging:()=>!!move,folded:()=>[...closed()??[]]}
}
