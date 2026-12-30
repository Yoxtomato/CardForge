import {marked} from '../node_modules/marked/lib/marked.esm.js'
import {splitMath,displayText,showMath} from './formula.mjs'

// Only consume Marked's tokens. No HTML string, user attributes or external
// image references are inserted into the document.
const syntax=/(?:^|\n) {0,3}(?:#{1,6}\s|>|[-+*]\s|\d+[.)]\s|(?:[-*=][ \t]*){3,}(?=\r?\n|$)|~{3}|\x60{3}|\|?[ \t]*:?-+[ \t]*:?\|)|[*_\x60]|~~|\][([]|https?:\/\//i
const cache=new Map()
let chars=0
export function clearMarkdown(){cache.clear();chars=0}
export function prepareBody(source,literal=false){
  const key=(literal?'p':'m')+source
  if(cache.has(key))return cache.get(key)
  const result=compile(source,literal)
  if(source.length<=32000){
    cache.set(key,result)
    chars+=key.length
    while(cache.size>1200||chars>500000){
      const first=cache.keys().next().value
      chars-=first.length
      cache.delete(first)
    }
  }
  return result
}
function compile(source,literal){
  const maybeMath=/[$\\]/.test(source)
  const plain=()=>{
    const parts=maybeMath?splitMath(source):[]
    return {source,parts,hasMath:parts.some(p=>p.tex)}
  }
  if(literal||source.length>120000||!syntax.test(source))return plain()
  try{
    // Keep TeX out of GFM emphasis and table parsing, including absolute
    // values, matrices and escaped delimiters. Code always stays literal.
    let prefix='\uE000'
    while(source.includes(prefix))prefix+='\uE001'
    const math=[]
    const protect=text=>splitMath(text).map(p=>p.tex?prefix+(math.push(p)-1)+'\uE002':p.text).join('')
    let masked=source
    if(maybeMath){
      const code=/(?:^|\n) {0,3}(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\1[ \t]*(?=\n|$)|$)|(\x60+)[^\n]*?\2/g
      let cursor=0
      masked=''
      for(const m of source.matchAll(code)){
        masked+=protect(source.slice(cursor,m.index))+m[0]
        cursor=m.index+m[0].length
      }
      masked+=protect(source.slice(cursor))
    }
    // GFM pads short rows up to the header's width. Bound amplification
    // before the lexer allocates those cells for pasted data.
    if(masked.includes('|')){
      const lines=masked.split('\n')
      let cells=0
      for(let i=0;i<lines.length;i++){
        if(!/^[ \t]*\|?[ \t]*:?-+[: \t]*\|/.test(lines[i]))continue
        const width=lines[i].split('|').length
        if(width>256)return plain()
        for(let j=i+1;j<lines.length&&lines[j].trim();j++){
          cells+=width
          if(cells>12000)return plain()
        }
      }
    }
    const tokens=marked.lexer(masked,{gfm:true,breaks:true})
    const pattern=new RegExp(prefix+'(\\d+)\uE002','g')
    // Map checkboxes to the original string, never to TeX placeholders or
    // re-serialized Markdown. Ambiguous syntax stays read-only.
    const tasks=new Map()
    if(/\[[ xX]\]/.test(source)){
      const marks=[...source.matchAll(/^(?:[ \t]*>[ \t]*)*[ \t]*(?:[-+*]|\d+[.)])[ \t]+\[([ xX])\](?=[ \t]|$)/gm)]
      const boxes=[]
      marked.walkTokens(tokens,t=>{if(t.type==='checkbox')boxes.push(t)})
      if(marks.length===boxes.length&&boxes.every((b,i)=>b.checked===(marks[i][1]!==' '))){
        boxes.forEach((b,i)=>tasks.set(b,marks[i].index+marks[i][0].length-2))
      }
    }
    return {source,tokens,pattern,math,tasks,hasMath:!!math.length}
  }catch{return plain()}
}

function el(parent,tag,cls,text){
  const child=document.createElement(tag)
  if(cls)child.className=cls
  if(text!=null)child.textContent=text
  parent.append(child)
  return child
}
function literalCode(parent,source,lang){
  if(source.length>16000||!/^(js|javascript|ts|typescript|json|python|py|css|cpp|c|java|sql|bash|sh)$/i.test(lang)){
    parent.textContent=source
    return
  }
  // A small local highlighter. Unknown languages and long code are plain text.
  const pattern=/(\/\/[^\n]*|#[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(\b\d+(?:\.\d+)?\b)|\b(?:let|var|const|class|import|from|return|await|async|function|if|else|elif|while|do|new|def|print|for|of|in|range|true|false|null|none|select|where|order|by|and|or|as|int|float|void|public|private|export|yield|try|except|throw|catch)\b/gi
  let cursor=0
  for(const m of source.matchAll(pattern)){
    parent.append(source.slice(cursor,m.index))
    el(parent,'span',m[1]?'mdComment':m[2]?'mdString':m[3]?'mdNumber':'mdKeyword',m[0])
    cursor=m.index+m[0].length
  }
  parent.append(source.slice(cursor))
}
function action(parent,text,title,fn){
  const b=el(parent,'span','mdAction',text)
  b.title=title
  b.tabIndex=0
  b.setAttribute('role','button')
  for(const name of ['pointerdown','dblclick'])b.addEventListener(name,e=>e.stopPropagation())
  b.onclick=e=>{e.preventDefault();e.stopPropagation();fn(b)}
  b.onkeydown=e=>{
    if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();b.click()}
  }
  return b
}
async function copy(button,value){
  const original=button.textContent
  try{await navigator.clipboard.writeText(value);button.textContent='已复制'}
  catch{button.textContent='复制失败'}
  setTimeout(()=>{button.textContent=original},1300)
}
function enlarge(table){
  const dialog=document.getElementById('tableViewer')
  const view=dialog.querySelector('.mdScroll')
  view.replaceChildren(table.cloneNode(true))
  dialog.onclose=()=>view.replaceChildren()
  dialog.showModal()
  view.scrollLeft=0
  view.focus()
}

export function showBody(container,plan,toggleTask=null){
  container.classList.toggle('markdown',!!plan.tokens)
  if(!plan.tokens){
    if(plan.hasMath)return showMath(container,plan.parts)
    container.textContent=displayText(plan.source)
    return 0
  }
  const {pattern,math}=plan,budget={count:0}
  let errors=0,remaining=12000
  const original=s=>s.replace(pattern,(_,i)=>math[i]?.raw??_)
  function richText(parent,s){
    if(!math.length){parent.append(s);return}
    let offset=0
    for(const m of s.matchAll(pattern)){
      parent.append(s.slice(offset,m.index))
      const fragment=document.createDocumentFragment()
      errors+=showMath(fragment,[math[m[1]]],budget)
      parent.append(fragment)
      offset=m.index+m[0].length
    }
    parent.append(s.slice(offset))
  }
  function render(parent,tokens,depth=0){
    if(depth>40)throw Error('nesting')
    for(const t of tokens){
      if(--remaining<0)throw Error('length')
      const children=target=>render(target,t.tokens||[],depth+1)
      switch(t.type){
        case 'space':break
        case 'paragraph':children(el(parent,'p'));break
        case 'heading':children(el(parent,'h'+t.depth));break
        case 'br':el(parent,'br');break
        case 'hr':el(parent,'hr');break
        case 'blockquote':children(el(parent,'blockquote'));break
        case 'strong':case 'em':case 'del':children(el(parent,t.type));break
        case 'escape':case 'text':
          if(t.tokens)children(parent)
          else richText(parent,t.text)
          break
        case 'list':{
          const list=el(parent,t.ordered?'ol':'ul')
          if(t.ordered&&t.start!==1)list.start=t.start
          for(const item of t.items)render(el(list,'li',item.task?'task':''),item.tokens,depth+1)
          break
        }
        case 'checkbox':{
          const at=plan.tasks.get(t),label=t.checked?'✓':''
          const interactive=toggleTask&&at!=null
          const box=interactive?action(parent,label,t.checked?'标记未完成':'标记完成',()=>toggleTask(at)):el(parent,'span','',label)
          box.className=t.checked?'taskDone':'taskBox'
          if(interactive){
            box.setAttribute('role','checkbox')
            box.setAttribute('aria-checked',String(t.checked))
            box.setAttribute('aria-label',box.title)
          }
          break
        }
        case 'codespan':el(parent,'code','mdInline',original(t.text));break
        case 'code':{
          const block=el(parent,'div','mdCode'),bar=el(block,'div','mdBar')
          const lang=t.lang?.split(/\s+/)[0].slice(0,32)||'code',src=original(t.text)
          el(bar,'span','',lang)
          action(bar,'复制','复制代码',b=>copy(b,src))
          literalCode(el(el(block,'pre','mdScroll'),'code'),src,lang)
          break
        }
        case 'table':{
          const block=el(parent,'div','mdTable')
          const view=el(block,'div','mdScroll'),table=el(view,'table')
          function row(section,cells,tag){
            const tr=el(section,'tr')
            for(const cell of cells){
              if(--remaining<0)throw Error('table')
              const td=el(tr,tag)
              if(cell.align)td.style.textAlign=cell.align
              render(td,cell.tokens,depth+1)
            }
          }
          row(el(table,'thead'),t.header,'th')
          const body=el(table,'tbody')
          for(const cells of t.rows)row(body,cells,'td')
          action(block,'展开表格 ↗','查看完整表格',()=>enlarge(table))
          break
        }
        case 'link':{
          let url
          try{url=new URL(original(t.href))}catch{}
          if(!url||!['http:','https:'].includes(url.protocol)){parent.append(original(t.raw));break}
          const link=action(parent,'','单击复制链接 · '+url.href,async b=>{
            try{await navigator.clipboard.writeText(url.href);b.title='链接已复制 · '+url.href}catch{b.title=url.href}
          })
          link.className='mdLink'
          children(link)
          break
        }
        default:parent.append(original(t.raw||''))
      }
    }
  }
  container.replaceChildren()
  try{render(container,plan.tokens)}
  catch{container.classList.remove('markdown');container.textContent=plan.source;return 0}
  for(const view of container.querySelectorAll('.mdScroll')){
    view.addEventListener('wheel',e=>{
      if(e.shiftKey||Math.abs(e.deltaX)>Math.abs(e.deltaY))e.stopPropagation()
    })
    view.onpointerdown=e=>{if(e.button===0&&view.scrollWidth>view.clientWidth)e.stopPropagation()}
  }
  return errors
}
