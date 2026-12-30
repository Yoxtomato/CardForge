const clamp=(v,min,max)=>Math.max(min,Math.min(max,v))

function icon(path){
  const ns='http://www.w3.org/2000/svg'
  const svg=document.createElementNS(ns,'svg')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  const line=document.createElementNS(ns,'path')
  line.setAttribute('d',path)
  svg.append(line)
  return svg
}

export function setupImageViewer(){
  const make=(parent,tag,id,text='')=>{
    const item=document.createElement(tag)
    item.id=id
    item.textContent=text
    parent.append(item)
    return item
  }
  // One dialog for the entire map. The card retains ownership of its blob URL.
  const dialog=make(document.body,'dialog','imageViewer')
  dialog.setAttribute('aria-labelledby','imageName')
  const bar=make(dialog,'div','imageBar')
  bar.append(icon('M5 3.5h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2ZM3 17l5-5 4 4 4-6 5 7M9 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0'))
  const label=make(bar,'div','imageLabel')
  const name=make(label,'strong','imageName')
  const dimensions=make(label,'span','imageDimensions')
  const tools=make(bar,'div','imageControls')
  function button(parent,id,title,path,text=''){
    const b=make(parent,'button',id,text)
    b.type='button'
    b.title=title
    b.setAttribute('aria-label',title)
    if(path)b.prepend(icon(path))
    return b
  }
  const fit=button(tools,'imageFit','适应窗口 (0)','M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5','适应')
  const actual=button(tools,'imageActual','原始像素 (1)',null,'1:1 原图')
  const less=button(tools,'imageZoomOut','缩小 (−)','M5 12h14')
  const percent=make(tools,'span','imagePercent')
  const more=button(tools,'imageZoomIn','放大 (+)','M5 12h14M12 5v14')
  const close=button(bar,'imageClose','关闭 (Esc)','M6 6l12 12M6 18 18 6')
  const stage=make(dialog,'div','imageStage')
  stage.tabIndex=0
  stage.autofocus=true
  const image=make(stage,'img','imageFull')
  image.draggable=false
  const message=make(stage,'span','imageMessage')
  make(dialog,'div','imageHelp','滚轮缩放　·　拖动平移　·　双击切换原图与适应　·　Esc 关闭')

  let w=0,h=0,x=0,y=0,scale=1,mode='fit',drag
  const ratio=()=>window.devicePixelRatio||1
  const maxZoom=()=>16/ratio()
  const fitZoom=()=>Math.min(2/ratio(),(stage.clientWidth-40)/w,(stage.clientHeight-40)/h)
  const minZoom=()=>Math.min(.05/ratio(),fitZoom())
  function draw(){
    // Keep part of the image within reach even after a large pan.
    const width=w*scale,height=h*scale,dpr=ratio()
    const dx=Math.min(40,width),dy=Math.min(40,height)
    x=clamp(x,dx-width,stage.clientWidth-dx)
    y=clamp(y,dy-height,stage.clientHeight-dy)
    const box=stage.getBoundingClientRect()
    const left=Math.round((x+box.left)*dpr)/dpr-box.left
    const top=Math.round((y+box.top)*dpr)/dpr-box.top
    Object.assign(image.style,{width:width+'px',height:height+'px',transform:'translate('+left+'px,'+top+'px)'})
    percent.textContent=Number((scale*dpr*100).toFixed(scale*dpr<.1?1:0))+'%'
    actual.setAttribute('aria-pressed',String(mode==='actual'))
    fit.setAttribute('aria-pressed',String(mode==='fit'))
    less.disabled=scale<=minZoom()
    more.disabled=scale>=maxZoom()
  }
  function reset(next){
    if(!w)return
    mode=next
    scale=mode==='fit'?fitZoom():1/ratio()
    x=(stage.clientWidth-w*scale)/2
    y=(stage.clientHeight-h*scale)/2
    draw()
  }
  function zoom(value,at=null){
    if(!w)return
    const r=stage.getBoundingClientRect()
    const cx=at?at.clientX-r.left:r.width/2,cy=at?at.clientY-r.top:r.height/2
    const next=clamp(value,minZoom(),maxZoom())
    x=cx-(cx-x)*next/scale
    y=cy-(cy-y)*next/scale
    scale=next
    mode=scale===1/ratio()?'actual':'free'
    draw()
  }
  fit.onclick=()=>reset('fit')
  actual.onclick=()=>reset('actual')
  less.onclick=()=>zoom(scale/1.25)
  more.onclick=()=>zoom(scale*1.25)
  close.onclick=()=>dialog.close()
  stage.onwheel=e=>{
    e.preventDefault()
    if(!drag)zoom(scale*Math.exp(-e.deltaY*(e.deltaMode ? .05 : .0018)),e)
  }
  stage.ondblclick=e=>mode==='fit'?zoom(1/ratio(),e):reset('fit')
  stage.onpointerdown=e=>{
    if(!w||drag||e.button!==0)return
    e.preventDefault()
    stage.focus({preventScroll:true})
    if(e.isTrusted)stage.setPointerCapture(e.pointerId)
    drag={id:e.pointerId,x:e.clientX,y:e.clientY}
    stage.classList.add('panning')
  }
  stage.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return
    x+=e.clientX-drag.x
    y+=e.clientY-drag.y
    drag.x=e.clientX
    drag.y=e.clientY
    draw()
  }
  function endPan(){
    if(drag&&stage.hasPointerCapture(drag.id))stage.releasePointerCapture(drag.id)
    drag=null
    stage.classList.remove('panning')
  }
  stage.onlostpointercapture=stage.onpointercancel=stage.onpointerup=endPan
  dialog.onkeydown=e=>{
    e.stopPropagation()
    if(e.key==='Escape')dialog.close()
    else if(e.key==='0')reset('fit')
    else if(e.key==='1')reset('actual')
    else if(e.key==='+'||e.key==='=')more.click()
    else if(e.key==='-')less.click()
    else return
    e.preventDefault()
  }
  const observer=new ResizeObserver(()=>{
    if(!dialog.open||!w)return
    if(mode==='free')draw()
    else reset(mode)
  })
  function missing(){
    image.hidden=tools.hidden=true
    message.hidden=false
    message.textContent='图片不可用，请检查学习集中的图片文件'
    dimensions.textContent=''
  }
  image.onload=()=>{
    if(!dialog.open)return
    w=image.naturalWidth
    h=image.naturalHeight
    dimensions.textContent=w+' × '+h+' px'
    message.hidden=true
    image.hidden=tools.hidden=false
    reset('fit')
    observer.observe(stage)
  }
  image.onerror=missing
  dialog.onclose=()=>{
    if(dialog.open)return
    endPan()
    observer.disconnect()
    w=h=0
    image.removeAttribute('src')
    image.removeAttribute('style')
    name.textContent=image.alt=dimensions.textContent=''
  }
  function open(card){
    if(document.querySelector('dialog[open]'))return
    const src=card.querySelector('.picture img')
    name.textContent=image.alt=src?.alt||'查看原图'
    w=h=0
    dimensions.textContent=''
    message.hidden=false
    message.textContent='正在加载图片…'
    image.hidden=tools.hidden=true
    dialog.showModal()
    if(src?.src.startsWith('blob:'))image.src=src.src
    else missing()
  }
  function attach(frame){
    const expand=document.createElement('span')
    expand.className='pictureExpand'
    expand.title='查看原图'
    expand.setAttribute('role','button')
    expand.setAttribute('aria-label',expand.title)
    expand.tabIndex=0
    expand.append(icon('M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6M4 4l6 6m4 4 6 6'))
    expand.onpointerdown=e=>{if(e.button===0)e.stopPropagation()}
    expand.ondblclick=e=>e.stopPropagation()
    expand.onclick=e=>{e.stopPropagation();open(frame.closest('.note'))}
    expand.onkeydown=e=>{
      if(e.key!=='Enter'&&e.key!==' ')return
      e.preventDefault()
      e.stopPropagation()
      expand.click()
    }
    frame.append(expand)
  }
  return {open,attach}
}
