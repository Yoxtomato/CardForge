// A PDF page may be released and remounted at another zoom while text streams.
// A failed text layer must not replace a successfully rendered page.
const viewports=new WeakMap()

export function mountText(pdf,page,wrap,viewport){
  const container=document.createElement('div')
  container.className='textLayer'
  container.style.setProperty('--total-scale-factor',String(viewport.scale*viewport.userUnit))
  delete wrap.dataset.noText
  wrap.append(container)
  let layer,disposed=false
  const ready=(async()=>{
    try{
      layer=new pdf.TextLayer({container,viewport,textContentSource:page.streamTextContent()})
      // Mirror the rounded CSS page box, with the width/height swapped before
      // applying the quarter-turn transforms. PDF.js positions runs in %.
      const quarter=viewport.rotation%180!==0
      container.style.width=Math.round(quarter?viewport.height:viewport.width)+'px'
      container.style.height=Math.round(quarter?viewport.width:viewport.height)+'px'
      await layer.render()
      if(disposed)return
      if(!layer.textContentItemsStr.some(s=>s.trim()))wrap.dataset.noText='true'
      viewports.set(container,viewport)
      container.dataset.ready='true'
    }catch(error){
      if(disposed)return
      container.remove()
      wrap.dataset.noText='true'
      console.warn('PDF 文字层不可用',error.message)
    }
  })()
  return {ready,destroy(){
    disposed=true
    layer?.cancel()
    viewports.delete(container)
    container.remove()
  }}
}

function clip(a,b){
  const left=Math.max(a.left,b.left),top=Math.max(a.top,b.top)
  const right=Math.min(a.right,b.right),bottom=Math.min(a.bottom,b.bottom)
  return right>left&&bottom>top?new DOMRect(left,top,right-left,bottom-top):null
}

function union(a,b){
  if(!a)return b
  if(!b)return a
  const x=Math.min(a.left,b.left),y=Math.min(a.top,b.top)
  return new DOMRect(x,y,Math.max(a.right,b.right)-x,Math.max(a.bottom,b.bottom)-y)
}

function pdfRect(viewport,page,rect){
  const point=(x,y)=>viewport.convertToPdfPoint(
    (x-page.left)*viewport.width/page.width,(y-page.top)*viewport.height/page.height)
  const [x1,y1]=point(rect.left,rect.top)
  const [x2,y2]=point(rect.right,rect.bottom)
  return new DOMRect(Math.min(x1,x2),Math.min(y1,y2),Math.abs(x2-x1),Math.abs(y2-y1))
}

function sameLine(a,b){
  const height=Math.min(a.height,b.height)
  const overlap=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)
  const gap=Math.max(a.left,b.left)-Math.min(a.right,b.right)
  return overlap>=height*.55 && gap<=height*.65
}

export function readSelection(scroll){
  const selection=window.getSelection()
  if(!selection?.rangeCount||selection.isCollapsed)return null
  const range=selection.getRangeAt(0)
  if(!scroll.contains(range.startContainer)||!scroll.contains(range.endContainer))return null
  const visible=scroll.getBoundingClientRect()
  const part=document.createRange(),rects=[],chunks=[]
  let bounds=null
  const layers=[...scroll.querySelectorAll('.page[data-page] > .textLayer[data-ready]')]
    .filter(layer=>range.intersectsNode(layer))
    .sort((a,b)=>Number(a.parentElement.dataset.page)-Number(b.parentElement.dataset.page))
  for(const layer of layers){
    const view=viewports.get(layer),page=layer.parentElement
    const box=page.getBoundingClientRect(),number=Number(page.dataset.page)
    if(!view||!box.width||!box.height)continue
    const seen=new Set()
    let previous=null,line=null,breakBefore=!!chunks.length
    // Select text-node slices, not whole spans. A Range across absolutely
    // positioned nodes also reports parent boxes and unselected line ends.
    for(const span of layer.children){
      if(!range.intersectsNode(span))continue
      if(span.localName==='br'){breakBefore=true;continue}
      const node=span.firstChild
      if(node?.nodeType!==Node.TEXT_NODE)continue
      const start=range.startContainer===node?range.startOffset:0
      const end=range.endContainer===node?range.endOffset:node.length
      if(end<=start)continue
      const text=node.data.slice(start,end)
      part.setStart(node,start)
      part.setEnd(node,end)
      let first=null
      for(const r of part.getClientRects()){
        const screen=clip(r,box)
        if(!screen)continue
        const current=pdfRect(view,box,screen)
        const key=[current.x,current.y,current.width,current.height].map(x=>x.toFixed(2)).join(',')+':'+text
        if(seen.has(key))continue
        seen.add(key)
        bounds=union(bounds,clip(screen,visible))
        if(!first)first=current
        if(line&&sameLine(line,current))line=union(line,current)
        else{
          if(line)rects.push([number,line.x,line.y,line.width,line.height])
          line=current
        }
      }
      if(!first)continue
      const last=chunks.at(-1)||''
      if(breakBefore){
        // Join wrapped Han text, but keep sentence and page boundaries.
        if(!previous||!/\p{Script=Han}$/u.test(last)||!/^\p{Script=Han}/u.test(text))chunks.push('\n')
      }else if(previous&&/[a-z0-9]$/i.test(last)&&/^[a-z0-9]/i.test(text)&&
        first.left-previous.right>Math.min(previous.height,first.height)*.15)chunks.push(' ')
      chunks.push(text)
      previous=first
      breakBefore=false
    }
    if(line)rects.push([number,line.x,line.y,line.width,line.height])
  }
  const text=chunks.join('').replace(/\u0000/g,'').replace(/[ \t]*\n[ \t]*/g,'\n').trim()
  return text&&bounds&&rects.length?{text,rects,bounds}:null
}
