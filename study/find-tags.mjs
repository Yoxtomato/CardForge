const clean=s=>s.trim().replace(/^#+/,'').trim()
const fold=s=>s.toLowerCase()
export function matchesCard(n,query){
  const q=fold(query.trim()),tags=n.tags||[]
  if(!q)return false
  if(q.startsWith('#'))return tags.some(t=>fold(t)===clean(q))
  return [n.title,n.body,...tags].some(s=>s&&fold(s).includes(q))
}

function add(parent,tag,cls,text){
  const el=document.createElement(tag)
  el.className=cls
  el.textContent=text
  if(tag==='button')el.type='button'
  parent.append(el)
  return el
}

export function setupFindTags({getNodes,jump,editor,notify}){
  const panel=document.createElement('section')
  panel.id='cardFind'
  panel.hidden=true
  panel.setAttribute('aria-label','查找当前学习集的卡片')
  panel.innerHTML=`<div class="findBar">
    <input id="findInput" type="search" placeholder="标题、正文或 #标签" aria-label="查找卡片" autocomplete="off">
    <span id="findCount" aria-live="polite"></span>
    <button id="findPrev" title="上一张 Shift+Enter">↑</button>
    <button id="findNext" title="下一张 Enter">↓</button>
    <button id="findClose" aria-label="关闭查找" title="关闭 Esc">×</button>
    </div><div id="findResults"></div>`
  document.body.append(panel)
  const $=id=>panel.querySelector('#find'+id)
  const input=$('Input'),results=$('Results')
  let hits=[],index=-1
  function status(){
    $('Count').textContent=hits.length?(index+1)+' / '+hits.length:''
    $('Prev').disabled=$('Next').disabled=!hits.length
  }
  function visit(i){
    if(!hits.length)return
    results.children[index]?.classList.remove('currentHit')
    index=(i+hits.length)%hits.length
    const hit=results.children[index]
    hit.classList.add('currentHit')
    hit.scrollIntoView({block:'nearest'})
    status()
    jump(hits[index])
    input.focus({preventScroll:true})
  }
  function step(by){
    visit(index<0&&by<0?hits.length-1:index+by)
  }
  function refresh(){
    if(panel.hidden)return
    const current=hits[index]?.id
    const q=input.value.trim(),nodes=getNodes()
    hits=nodes.filter(n=>matchesCard(n,q))
    index=hits.findIndex(n=>n.id===current)
    results.replaceChildren()
    status()
    if(!q){
      add(results,'div','findHint','查找当前学习集，包含折叠的分支')
      const tags=new Set(nodes.flatMap(n=>n.tags||[]))
      if(tags.size)for(const t of tags)add(results,'button','cardTag','#'+t).onclick=()=>open('#'+t)
      return
    }
    if(!hits.length)add(results,'div','findHint','没有找到匹配的卡片')
    for(const [i,n] of hits.entries()){
      const hit=add(results,'button','findHit','')
      const label=n.title.trim()||n.body.trim().split('\n',1)[0]||(n.image?'图片卡':'交互演示')
      add(hit,'span','findTitle',label)
      const tags=(n.tags||[]).map(t=>'#'+t).join('  ')
      const pos=fold(n.body).indexOf(fold(q))
      const excerpt=(pos>16?'…':'')+n.body.slice(Math.max(0,pos-16),Math.max(0,pos)+66).trim()
      const detail=q.startsWith('#')||pos<0?tags||excerpt:excerpt
      if(detail&&detail!==label)add(hit,'span','findDetail',detail)
      hit.onclick=()=>visit(i)
      if(i===index)hit.classList.add('currentHit')
    }
  }
  function open(query=''){
    if(!editor.hidden)return
    if(panel.hidden||query)input.value=query
    panel.hidden=false
    refresh()
    input.focus({preventScroll:true})
    input.select()
  }
  function close(){
    panel.hidden=true
    results.replaceChildren()
    input.value=''
    index=-1
    hits=[]
  }
  input.oninput=refresh
  $('Close').onclick=close
  $('Next').onclick=()=>step(1)
  $('Prev').onclick=()=>step(-1)
  panel.onkeydown=e=>{
    if(e.isComposing||e.keyCode===229)return
    if(e.key==='Escape')close()
    else if(e.key==='ArrowDown'||e.key==='ArrowUp'||(e.key==='Enter'&&e.target===input))
      step(e.key==='ArrowUp'||e.shiftKey?-1:1)
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  function decorate(n){
    if(!n.tags?.length)return
    const wrap=add(n.el,'div','cardTags','')
    for(const tag of n.tags){
      const chip=add(wrap,'span','cardTag','#'+tag)
      chip.setAttribute('role','button')
      chip.tabIndex=0
      chip.title='查找标签 #'+tag
      chip.onclick=e=>{e.stopPropagation();open('#'+tag)}
      chip.onpointerdown=chip.ondblclick=e=>e.stopPropagation()
      chip.onkeydown=e=>{
        if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();open('#'+tag)}
      }
    }
  }

  const row=document.createElement('div')
  row.id='tagEntry'
  editor.querySelector('#editActions').before(row)
  const tags=add(row,'input','','')
  tags.id='noteTags'
  tags.autocomplete='off'
  tags.placeholder='添加标签，逗号分隔或回车确认'
  tags.setAttribute('aria-label','卡片标签')
  let stored=[]
  function value(){
    return [...new Set([...stored,...tags.value.split(/[,，]/).map(clean).filter(Boolean)])]
  }
  function paint(){
    for(const chip of row.querySelectorAll('button'))chip.remove()
    for(const t of stored){
      const chip=add(row,'button','cardTag','#'+t+'  ×')
      tags.before(chip)
      chip.title='移除标签 '+t
      chip.onclick=()=>{
        stored=stored.filter(s=>s!==t)
        update()
      }
    }
  }
  function update(){
    paint()
    tags.focus({preventScroll:true})
    tags.dispatchEvent(new Event('input',{bubbles:true}))
    tags.scrollIntoView({block:'nearest'})
  }
  function commit(){
    const next=value()
    if(next.length>20||next.some(t=>[...t].length>32))return notify('最多 20 个标签，每个不超过 32 字')
    stored=next
    tags.value=''
    update()
  }
  tags.onkeydown=e=>{
    if(e.isComposing||e.keyCode===229||e.ctrlKey||e.altKey||e.metaKey)return
    if(e.key==='Enter'||e.key===','||e.key==='，'){
      e.stopPropagation()
      e.preventDefault()
      commit()
    }else if(e.key==='Backspace'&&!tags.value&&stored.length){
      e.preventDefault()
      tags.value=stored.pop()
      update()
    }
  }
  function start(initial=[]){
    stored=[...initial]
    tags.value=''
    paint()
  }
  return {open,close,refresh,decorate,start,value,reset:()=>start()}
}
