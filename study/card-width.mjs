// Logical pixels at 100%. Keep the image paste anchor and preview in sync.
export function imagePreview(width,height){
  const scale=Math.min(1,624/width,480/height)
  const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale))
  return {w,h,cardWidth:Math.max(160,w+16),cardHeight:Math.max(40,h)+16}
}

export function automaticWidth({heading=0,text=0,formula=0,picture=0,demo=false}){
  // Measure the longest line, so a list of short rows can stay compact.
  // Widen long paragraphs gradually and snap to an 8px grid.
  const prose=text?Math.min(480,Math.max(244,Math.ceil(Math.sqrt(text*96)/8)*8)):0
  const title=Math.min(text?480:240,Math.ceil(heading/8)*8)
  const media=Math.max(picture,demo?452:0)
  return Math.max(140,prose,title,media,Math.min(800,Math.ceil(formula)))
}

// Measure natural content before applying any new widths. Do not measure a
// transformed bounding rectangle or recalculate on pan/zoom.
export function sizeCards(nodes){
  const items=nodes.map(n=>{
    const heading=n.el.querySelector('.noteHeading'),text=n.el.querySelector('.noteText')
    for(const part of [heading,text])if(part){
      part.style.width='max-content'
      part.style.maxWidth='2600px'
    }
    return {n,heading,text}
  })
  for(const item of items){
    const {n,heading,text}=item
    const inset=n.doc?26:30
    let formula=0
    for(const box of text?.querySelectorAll('.mathBlock:not(.mathError),.mathInline:not(.mathError)')||[])
      formula=Math.max(formula,box.offsetWidth+inset+3)
    for(const block of text?.querySelectorAll('table,pre code')||[])
      formula=Math.max(formula,block.offsetWidth+inset+(block.localName==='code'?27:6))
    item.width=automaticWidth({
      heading:heading?heading.offsetWidth+4:0,
      text:text?text.offsetWidth:0,
      formula,picture:n.image?imagePreview(n.image.width,n.image.height).cardWidth:0,demo:!!n.demoHtml
    })
  }
  for(const {n,heading,text,width} of items){
    for(const part of [heading,text])if(part){
      part.style.width=''
      part.style.maxWidth=''
    }
    n.autoWidth=width
    setCardWidth(n,n.width)
  }
}

export const minWidth=n=>n.demoHtml?320:140
export const maxWidth=1200
export const standardWidth=360

// Compare current widths in canvas units. A single common minimum keeps
// embedded demonstrations usable without making a mixed selection uneven.
export function groupWidths(cards){
  let widest=0,narrowest=maxWidth,minimum=140
  for(const card of cards){
    const w=Math.round(card.w)
    widest=Math.max(widest,w)
    narrowest=Math.min(narrowest,w)
    minimum=Math.max(minimum,minWidth(card))
  }
  return {widthWidest:Math.max(minimum,widest),widthDefault:standardWidth,
    widthNarrowest:Math.max(minimum,narrowest)}
}
export function setCardWidth(n,width){
  const next=width==null?n.autoWidth:Math.min(maxWidth,Math.max(minWidth(n),Math.round(width)))
  n.el.style.width=next+'px'
  n.el.classList.toggle('fixedWidth',width!=null)
  if(n.image){
    const {width:w,height:h}=n.image
    const scale=width==null?Math.min(1,624/w,480/h):Math.min(1,(next-16)/w,1200/h)
    const frame=n.el.querySelector('.picture')
    const image=frame.querySelector('img')
    const height=Math.max(1,Math.round(h*scale))
    frame.style.height=(Math.max(40,height)+14)+'px'
    if(image){
      image.width=Math.max(1,Math.round(w*scale))
      image.height=height
    }
  }
  return next
}
