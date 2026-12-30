import {readSelection} from './pdf-text.mjs'

const $=id=>document.getElementById(id)
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(v,hi))

export function setupExcerpts({scroll,current,notes,locate,notify}){
  const bar=$('excerptMenu'),save=$('makeExcerpt'),root=$('rootExcerpt'),palette=$('excerptColors')
  let picked=null,press=null,timer=0,color=0,saving=false,lastHit=null
  function selectColor(i){
    color=i
    for(const swatch of palette.children)swatch.setAttribute('aria-pressed',String(Number(swatch.value)===color))
  }
  for(const [i,ink,title] of [[0,'#fff6a7','浅黄'],[2,'#abe5cc','薄荷'],[1,'#afd2fd','天蓝'],[4,'#f7c2cf','浅粉']]){
    const button=document.createElement('button')
    button.className='excerptColor'
    button.value=i
    button.title='高亮与卡片颜色 · '+title
    button.setAttribute('aria-label',title)
    button.style.setProperty('--ink',ink)
    button.onclick=()=>selectColor(i)
    palette.append(button)
  }
  selectColor(0)
  function dismiss(clear=false){
    clearTimeout(timer)
    picked=null
    bar.hidden=true
    const selection=window.getSelection()
    if(clear&&scroll.contains(selection.anchorNode))selection.removeAllRanges()
  }
  function show(){
    if(press||saving||document.body.inert||document.querySelector('dialog[open]'))return
    const doc=current(),selection=readSelection(scroll)
    if(!selection||!doc){dismiss();return}
    const {text,rects,bounds}=selection
    const parent=notes.focus()
    picked={doc,text,rects,parentId:parent?.id||null}
    root.hidden=!parent
    save.textContent=parent?'摘录为子卡':'摘录'
    save.title=parent?'添加到「'+(parent.title||parent.body||'选中卡片').slice(0,40)+'」下':'在画布中创建摘录卡片'
    bar.hidden=false
    const panel=scroll.getBoundingClientRect()
    const cx=(bounds.left+bounds.right)/2
    const w=bar.offsetWidth,h=bar.offsetHeight
    const x=clamp(cx-w/2,Math.max(5,panel.left+4),Math.min(innerWidth-w-5,panel.right-w-4))
    const above=bounds.bottom+h+14>panel.bottom&&bounds.top-h-12>=panel.top
    bar.classList.toggle('above',above)
    bar.style.left=x+'px'
    bar.style.top=clamp(above?bounds.top-h-10:bounds.bottom+10,panel.top+6,panel.bottom-h-8)+'px'
    bar.style.setProperty('--tail',clamp(cx-x,14,w-14)+'px')
  }
  function schedule(){
    clearTimeout(timer)
    timer=setTimeout(show,35)
  }
  async function create(independent){
    const p=picked
    if(!p||saving||current()!==p.doc)return dismiss()
    if(p.text.length>120000||p.rects.length>4096)return notify('选择内容过长，请分段摘录')
    if(notes.busy())return notify('请先完成当前卡片操作')
    saving=true
    bar.inert=true
    try{
      if(await notes.excerpt({doc:p.doc.id,text:p.text,rects:p.rects},independent?null:p.parentId,color)){
        dismiss(true)
      }
    }finally{bar.inert=false;saving=false}
  }
  save.onclick=()=>create(false)
  root.onclick=()=>create(true)
  $('copyQuote').onclick=async()=>{
    if(!picked)return
    try{
      await navigator.clipboard.writeText(picked.text)
      dismiss(true)
      notify('已复制所选文字')
    }catch{notify('请按 Ctrl+C 复制所选文字')}
  }
  // Do not collapse the native browser selection on a toolbar click.
  bar.onpointerdown=e=>{if(e.button===0)e.preventDefault()}
  function hit(e){
    const page=e.target.closest?.('.page')
    if(!page)return []
    const ids=new Set(),presets=new Set()
    for(const mark of page.querySelectorAll('.pdfHighlight')){
      const r=mark.getBoundingClientRect()
      if(e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom)
        (mark.classList.contains('presetMark')?presets:ids).add(mark.dataset.card)
    }
    return [...ids,...presets]
  }
  document.addEventListener('pointerdown',e=>{
    if(bar.contains(e.target))return
    if(!scroll.contains(e.target))lastHit=null
    dismiss(!scroll.contains(e.target))
    press=e.button===0&&scroll.contains(e.target)?{x:e.clientX,y:e.clientY,id:e.pointerId}:null
  },true)
  document.addEventListener('pointerup',e=>{
    const start=press
    if(!start||start.id!==e.pointerId)return
    press=null
    if(!window.getSelection().isCollapsed){lastHit=null;schedule();return}
    if(Math.hypot(e.clientX-start.x,e.clientY-start.y)>4||!scroll.contains(e.target))return
    const ids=hit(e)
    if(!ids.length){lastHit=null;return}
    // First reveal a personal excerpt, even when it overlaps a tutorial mark.
    // Cycle only if the same highlights were clicked consecutively.
    const repeat=lastHit && lastHit.id===notes.current()?.id &&
      lastHit.ids.length===ids.length&&ids.every((id,i)=>id===lastHit.ids[i])
    const id=ids[repeat?(ids.indexOf(lastHit.id)+1)%ids.length:0]
    lastHit={id,ids}
    locate(id)
  })
  scroll.addEventListener('pointermove',e=>{
    const layer=e.target.closest('.textLayer')
    if(!press&&layer)layer.classList.toggle('overExcerpt',hit(e).length>0)
  })
  document.addEventListener('pointercancel',()=>{press=null;dismiss()})
  document.addEventListener('selectionchange',()=>{
    if(press||saving)return
    const sel=window.getSelection()
    if(!sel.isCollapsed&&scroll.contains(sel.anchorNode))schedule()
    else dismiss()
  })
  document.addEventListener('keydown',e=>{
    if(bar.hidden||e.isComposing)return
    if(e.key==='Escape'){dismiss(true);e.preventDefault();e.stopImmediatePropagation()}
    else if(e.key==='Enter'&&!bar.contains(e.target)){e.preventDefault();e.stopImmediatePropagation();create(false)}
  },true)
  scroll.addEventListener('scroll',()=>{if(picked&&!press)schedule()},{passive:true})
  return {reset(){lastHit=null;press=null;dismiss(true)}}
}
