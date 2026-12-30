const $=id=>document.getElementById(id)
const name=n=>n.title.trim()||n.body.trim().split('\n',1)[0]||(n.image?'图片卡':'交互演示')
const arrow=both=>both?'↔':'→'

// Cubic curves in screen space. Exit on the outside of parallel branches
// to leave the parent/child connector and its fold switch accessible.
function route(a,b,width,z){
  let x1,x2,y1,y2,cx1,cx2,cy1,cy2
  const gap=Math.max(b.l-a.r,a.l-b.r)
  const vgap=Math.max(b.t-a.b,a.t-b.b)
  if(vgap>=36&&gap<0){
    // Keep labels between sibling cards, away from the parent switch.
    const down=b.t>a.b
    x1=(a.l+a.r)/2;x2=(b.l+b.r)/2
    y1=down?a.b+4:a.t-4;y2=down?b.t-4:b.b+4
    const bow=Math.min(60,vgap*.28)
    cx1=x1+bow;cx2=x2+bow;cy1=cy2=(y1+y2)/2
  }else if(gap>width+42){
    const forward=b.l>a.r
    x1=forward?a.r+4:a.l-4
    x2=forward?b.l-4:b.r+4
    y1=a.t+(a.b-a.t)*.7
    y2=b.t+(b.b-b.t)*.7
    cx1=cx2=(x1+x2)/2
    const bow=vgap>0?0:Math.min(80,Math.abs(x1-x2)*.2)
    cy1=y1+bow;cy2=y2+bow
  }else if(gap>0&&vgap<0){
    x1=(a.l+a.r)/2;x2=(b.l+b.r)/2
    y1=a.t-4;y2=b.t-4
    cx1=x1;cx2=x2;cy1=cy2=Math.min(y1,y2)-Math.min(104,36+42*z)
  }else{
    x1=a.r+4
    x2=b.r+4
    y1=a.t+(a.b-a.t)*(a.kids ? .76 : .5)
    y2=b.t+(b.b-b.t)*(b.kids ? .76 : .5)
    const bend=Math.max(width*.68+20,Math.min(142,Math.abs(y1-y2)*.22))
    cx1=cx2=Math.max(x1,x2)+bend
    cy1=y1;cy2=y2
  }
  return {d:'M'+x1+' '+y1+' C'+[cx1,cy1,cx2,cy2,x2,y2].join(' '),
    x:(x1+3*cx1+3*cx2+x2)/8,y:(y1+3*cy1+3*cy2+y2)/8}
}

export function setupLinks({jump,command,notify,ready,getView}){
  const dialog=$('linkDialog'),picker=$('pickTarget'),label=$('linkLabel'),both=$('linkBoth')
  const paths=$('linkPaths'),labels=$('linkLabels')
  let source=null,edges=[],editing=null
  function cancel(){
    source?.el.classList.remove('choosingLink')
    source=null
    picker.hidden=true
    $('map').classList.remove('pickingTarget')
  }
  function begin(n){
    cancel()
    source=n
    n.el.classList.add('choosingLink')
    $('map').classList.add('pickingTarget')
    picker.hidden=false
    position()
  }
  function choose(n){
    if(!source)return false
    if(n===source){notify('请选择另一张卡片');return true}
    const old=edges.find(e=>(e.from===source&&e.to===n)||(e.to===source&&e.from===n))
    open(old||{from:source,to:n})
    return true
  }
  function open(edge){
    if(!ready())return
    cancel()
    editing=edge
    $('linkFrom').textContent=$('linkFrom').title=name(edge.from)
    $('linkTo').textContent=$('linkTo').title=name(edge.to)
    label.value=edge.value?.label||''
    both.checked=!!edge.value?.bidirectional
    $('linkArrow').textContent=arrow(both.checked)
    $('linkRemove').hidden=!edge.value
    $('linkError').textContent=''
    dialog.showModal()
    label.focus()
    label.select()
  }
  async function save(remove){
    if(!editing||!ready())return
    const {from,to,value}=editing
    const change={type:remove?'unlink':'link',id:from.id,targetId:to.id}
    if(!remove){
      if([...label.value].length>80){
        $('linkError').textContent='标注不能超过 80 个字符'
        return
      }
      change.label=label.value.trim()
      change.bidirectional=both.checked
      if(value&&value.label===change.label&&value.bidirectional===change.bidirectional){dialog.close();return}
    }
    dialog.inert=true
    try{
      if(await command(change))dialog.close()
      else $('linkError').textContent='未能保存，请检查标注并重试'
    }finally{dialog.inert=false}
  }
  $('abandonLink').onclick=cancel
  $('linkCancel').onclick=()=>dialog.close()
  $('linkRemove').onclick=()=>save(true)
  $('linkForm').onsubmit=e=>{e.preventDefault();save(false)}
  both.onchange=()=>{$('linkArrow').textContent=arrow(both.checked)}
  dialog.onclose=()=>{if(!dialog.open)editing=null}

  function chip(from,to,edge){
    let row=from.el.querySelector('.jumpRow')
    if(!row){
      row=document.createElement('div')
      row.className='jumpRow'
      from.el.append(row)
    }
    const item=document.createElement('span')
    item.className='jumpChip'
    item.tabIndex=0
    item.setAttribute('role','button')
    item.title='跳转到「'+name(to)+'」 · 右键编辑链接'
    item.textContent=(edge.value.bidirectional?'↔ ':'↗ ')+(edge.value.label||name(to))
    item.onpointerdown=item.ondblclick=e=>e.stopPropagation()
    item.onclick=e=>{e.stopPropagation();if(!choose(from))jump(to)}
    item.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();open(edge)}
    item.onkeydown=e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();item.click()}
    }
    row.append(item)
  }
  function clear(){
    cancel()
    if(dialog.open)dialog.close()
    paths.replaceChildren()
    labels.replaceChildren()
    edges=[]
  }
  function rebuild(byId){
    cancel()
    paths.replaceChildren()
    labels.replaceChildren()
    edges=[]
    for(const from of byId.values())for(const value of from.links||[]){
      const to=byId.get(value.targetId)
      if(!to)continue
      const path=document.createElementNS(paths.namespaceURI,'path')
      path.setAttribute('class','relationPath')
      path.setAttribute('marker-end','url(#arrowTip)')
      if(value.bidirectional)path.setAttribute('marker-start','url(#arrowTip)')
      paths.append(path)
      const tag=document.createElement('button')
      tag.className='linkLabel'
      tag.textContent=arrow(value.bidirectional)+(value.label?' '+value.label:'')
      tag.title=name(from)+' '+arrow(value.bidirectional)+' '+name(to)+(value.label?'\n'+value.label:'')+'\n点击编辑链接'
      labels.append(tag)
      const edge={from,to,value,path,tag}
      edges.push(edge)
      tag.onclick=()=>open(edge)
      chip(from,to,edge)
      if(value.bidirectional)chip(to,from,edge)
    }
    for(const edge of edges)edge.width=edge.tag.offsetWidth
  }
  function position(moving,x=0,y=0){
    const {z,dx,dy,left,right}=getView()
    if(source)picker.style.left=(left+right)/2+'px'
    function rect(n){
      const l=dx+n.x*z+(moving?.has(n)?x:0),t=dy+n.y*z+(moving?.has(n)?y:0)
      return {l,t,r:l+n.w*z,b:t+n.h*z,kids:n.kids.length}
    }
    for(const {from,to,path,tag,width} of edges){
      const hidden=from.el.hidden||to.el.hidden
      path.style.display=hidden?'none':''
      tag.hidden=hidden
      if(hidden)continue
      const scale=Math.min(1,Math.max(.6,z))
      const line=route(rect(from),rect(to),width*scale,z)
      path.setAttribute('d',line.d)
      tag.style.transform='translate('+line.x+'px,'+line.y+'px) translate(-50%,-50%) scale('+scale+')'
    }
  }
  return {begin,cancel,choose,clear,rebuild,position,picking:()=>!!source}
}
