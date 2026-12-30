import {render} from '../node_modules/katex/dist/katex.mjs'

// Keep source text intact. Escaped pairs are consumed together,
// so \$ is literal and a \\ row separator in an array stays inside the math.
const delimiters = new Map([['$', '$'], ['$$', '$$'], ['\\(', '\\)'], ['\\[', '\\]']])
export function splitMath(source) {
  const parts=[]
  let open=null, cursor=0
  for(const match of source.matchAll(/\\(?:[^\r\n])|\$\$?|\r?\n/g)){
    const token=match[0], i=match.index, end=i+token.length
    if(open){
      if(token===open.close){
        // A single dollar next to a space or before a digit is often currency.
        if(token==='$' && (/\s/.test(source[i-1])||/[0-9]/.test(source[end]))){
          open=null
        }else{
          const tex=source.slice(open.start+open.token.length,i).trim()
          if(tex){
            if(cursor<open.start)parts.push({text:source.slice(cursor,open.start)})
            parts.push({tex,block:open.block,raw:source.slice(open.start,end)})
            cursor=end
          }
          open=null
          continue
        }
      }else if(!delimiters.has(token) && (open.block || !token.endsWith('\n'))){
        continue
      }else open=null
    }
    if(!delimiters.has(token) || (token==='$' && /\s/.test(source[end])))continue
    open={token,start:i,close:delimiters.get(token),block:token==='$$'||token==='\\['}
  }
  if(cursor<source.length)parts.push({text:source.slice(cursor)})
  return parts
}

// Load local math fonts before taking the first card measurements. No font
// requests on the normal path through a study containing only plain text.
let fonts
export function mathFonts(){
  return fonts??=Promise.allSettled([...document.fonts]
    .filter(face=>face.family.includes('KaTeX_')).map(face=>face.load()))
}

export function mathOptions(part){
  if(part.tex.length>4096)throw Error('单个公式超过 4096 个字符')
  return {
    displayMode:part.block, throwOnError:true, strict:'ignore',
    maxSize:12, maxExpand:500, macros:{},
    trust:()=>{throw Error('公式中不能使用链接、外部资源或 HTML')}
  }
}

export function displayText(source){
  return source.replace(/\\(\\|\$)/g,(pair,c)=>c==='$'?c:pair)
}

export function showMath(container,parts,budget={count:0}){
  container.replaceChildren()
  let errors=0
  for(const [i,part] of parts.entries()){
    if(!part.tex){
      // The block itself supplies a line break on both sides.
      let text=part.text
      if(parts[i-1]?.block)text=text.replace(/^\r?\n/,'')
      if(parts[i+1]?.block)text=text.replace(/\r?\n$/,'')
      container.append(displayText(text))
      continue
    }
    const box=document.createElement('span')
    box.className=part.block?'mathBlock':'mathInline'
    try{
      if(++budget.count>128)throw Error('每张卡片最多排版 128 个公式')
      render(part.tex,box,mathOptions(part))
    }catch(error){
      errors++
      box.classList.add('mathError')
      box.textContent=part.raw
      box.title='公式未能排版，保留原文。'+error.message.slice(0,180)
    }
    container.append(box)
  }
  return errors
}

// Measure in untransformed CSS pixels, independent of the map's current scale.
// Card width is resolved first. Never sacrifice legibility for a single line.
export function fitMath(container,card=null){
  // A drag can pass the overflow threshold many times. Reuse the formula
  // nodes, remove previous scroll frames and measure their original sizes.
  for(const frame of container.querySelectorAll('.wideMath')){
    const box=frame.querySelector('.mathBlock,.mathInline')
    if(box)frame.replaceWith(box)
  }
  const equations=[...container.querySelectorAll('.mathBlock:not(.mathError),.mathInline:not(.mathError)')]
    .filter(box=>!box.closest('table'))
  if(!equations.length)return
  for(const box of equations)box.style.zoom=''
  const widths=equations.map(box=>box.offsetWidth)
  const style=getComputedStyle(container)
  const padding=parseFloat(style.paddingLeft)+parseFloat(style.paddingRight)
  const lineWidth=container.clientWidth-padding
  if(lineWidth<=2)return
  const limits=equations.map(box=>Math.min(lineWidth,box.closest('li,p,blockquote,h1,h2,h3,h4,h5,h6')?.clientWidth||lineWidth))
  equations.forEach((box,i)=>{
    const available=limits[i]
    if(widths[i]+2<=available)return
    const scale=(available-2)/widths[i]
    box.style.zoom=String(Math.max(.85,scale))
    if(!card||scale>=.85)return
    const frame=document.createElement('span')
    frame.className='wideMath'
    const viewport=document.createElement('span')
    viewport.className='mathScroll'
    const expand=document.createElement('span')
    expand.className='expandMath'
    expand.textContent='展开公式 ↗'
    expand.tabIndex=0
    expand.setAttribute('role','button')
    box.replaceWith(frame)
    viewport.append(box)
    frame.append(viewport,expand)
    for(const event of ['pointerdown','dblclick','click'])frame.addEventListener(event,e=>e.stopPropagation())
    expand.onclick=()=>{
      const dialog=document.getElementById('formulaViewer')
      const full=box.cloneNode(true)
      full.style.zoom=''
      const view=dialog.querySelector('.mathScroll')
      view.replaceChildren(full)
      dialog.onclose=()=>view.replaceChildren()
      dialog.showModal()
      view.scrollLeft=0
      view.focus()
    }
    expand.onkeydown=e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();expand.click()}
    }
  })
}
