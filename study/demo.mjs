// Only the desktop host creates runnable pages. Source is always plain text here.
export function unwrapDemo(source){
  return source.trim().match(/^```(?:html?)?\s*\r?\n([\s\S]*?)\r?\n```$/i)?.[1]??source
}
export const looksLikeDemo=text=>/^\s*(?:<!doctype\s+html\b|<html\b)/i.test(unwrapDemo(text))
export const sampleDemo=`<!doctype html>
<html lang="zh-CN">
<style>
body{padding:18px;color:#193956;font-family:system-ui,sans-serif}
div{display:flex;align-items:baseline;justify-content:space-between}
strong{font-size:20px;letter-spacing:.3px}small{color:#406e92;font-size:13px}
svg{display:block;width:100%;margin:15px 0 12px;border-radius:10px;background:#f1f7fc}
input{width:100%;margin:10px 0 0;accent-color:#147caa;cursor:pointer}
output{font-size:15px;font-weight:600;color:#15759b}
</style>
<div><strong>周期与频率</strong><output id="freq"></output></div>
<svg viewBox="0 0 400 140" aria-label="一秒内的正弦波">
  <defs><pattern id="grid" width="40" height="28" patternUnits="userSpaceOnUse">
    <path d="M40 0H0V28" stroke="#c6dbea" fill="none"/>
  </pattern></defs>
  <rect width="400" height="140" fill="url(#grid)"/>
  <path d="M0 70H400" stroke="#98b7cd" stroke-dasharray="4 4"/>
  <path id="wave" stroke="#147caa" stroke-width="3.4" fill="none"/>
</svg>
<div><label for="period">周期 T</label><small id="value"></small></div>
<input id="period" type="range" min="100" max="1000" step="10" value="250">
<script>
const period=document.querySelector('#period')
function plot(){
  const t=period.value/1000
  document.querySelector('#value').textContent=period.value+' ms'
  document.querySelector('#freq').textContent='f = '+(1/t).toFixed(2)+' Hz'
  let d='M'
  for(let x=0;x<=400;x++)d+=x+' '+(70-48*Math.sin(2*Math.PI*x/(400*t)))+' '
  document.querySelector('#wave').setAttribute('d',d)
}
period.oninput=plot
plot()
</script></html>`

// Keep the iframe mounted on enlargement so its sliders and animation retain state.
export function mountDemo(node,issuePage,onEdit,previous){
  const card=node.el
  card.classList.add('demoNote')
  if(previous&&typeof card.moveBefore==='function'){
    // Reattaching an iframe with appendChild would restart its browsing
    // context. Move the mounted host only for identical, already-run code.
    card.moveBefore(previous.host,null)
    previous.attach(node,onEdit)
    return
  }
  previous?.stop()
  const host=document.createElement('div')
  host.className='demoHost'
  host.innerHTML=`<div class="demoStage" popover="manual">
    <div class="demoBar">
      <span class="demoBadge">交互演示</span><span class="demoStatus" role="status">未运行</span>
      <button class="demoEdit" type="button">源码</button>
      <button class="demoExpand" type="button">放大</button>
      <button class="demoStop" type="button" hidden>停止</button>
    </div>
    <div class="demoViewport">
      <div class="demoIdle">
        <svg viewBox="0 0 160 42" aria-hidden="true"><path d="M2 21C15 -3 28 -3 41 21S67 45 80 21S106 -3 119 21S145 45 158 21" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>
        <button type="button" class="demoRun">▶　运行演示</button>
        <span>离线 HTML · 仅运行你信任的代码</span>
      </div>
    </div>
    <div class="demoError" role="alert" hidden></div>
  </div>`
  card.append(host)
  const el=part=>host.querySelector('.demo'+part)
  const stage=el('Stage'),viewport=el('Viewport'),idle=el('Idle'),stop=el('Stop')
  const expand=el('Expand'),run=el('Run'),status=el('Status'),error=el('Error')
  let frame,request=0
  const expanded=()=>stage.matches(':popover-open')
  function resize(big){
    if(big&&!expanded())stage.showPopover()
    if(!big&&expanded())stage.hidePopover()
    expand.textContent=big?'还原':'放大'
  }
  function report(text){
    error.textContent=text
    error.hidden=!text
  }
  function onError(e){
    if(frame&&e.source===frame.contentWindow&&e.data?.event==='demoError'&&typeof e.data.message==='string')
      report(e.data.message.slice(0,200))
  }
  function halt(){
    ++request
    window.removeEventListener('message',onError)
    frame?.remove()
    frame=null
    idle.hidden=run.disabled=false
    stop.hidden=true
    report('')
    status.textContent='未运行'
  }
  run.onclick=async()=>{
    const token=++request
    report('')
    status.textContent='正在准备…'
    run.disabled=true
    try{
      const url=await issuePage(unwrapDemo(node.demoHtml))
      if(request!==token||!host.isConnected||card.hidden)return
      frame=document.createElement('iframe')
      frame.title=node.title||'交互演示'
      frame.setAttribute('sandbox','allow-scripts')
      frame.referrerPolicy='no-referrer'
      frame.src=url
      window.addEventListener('message',onError)
      frame.onload=()=>{if(request===token)status.textContent='运行中'}
      viewport.append(frame)
      idle.hidden=true
      stop.hidden=false
    }catch(e){halt();report(e.message)}
  }
  stop.onclick=halt
  expand.onclick=()=>resize(!expanded())
  const controller={
    host,
    get running(){return !!frame},
    stop(){resize(false);halt()},
    attach(next,edit){
      node=next
      if(frame)frame.title=node.title||'交互演示'
      el('Edit').onclick=()=>{resize(false);edit()}
      node.demo=controller
      node.stopDemo=controller.stop
      node.shrinkDemo=()=>{if(expanded()){resize(false);return true}}
    }
  }
  controller.attach(node,onEdit)
  // Handles in the card header and empty areas remain available for dragging.
  for(const type of ['pointerdown','click','dblclick'])host.addEventListener(type,e=>{
    if(e.target.closest('button')||expanded())e.stopPropagation()
  })
  stage.addEventListener('wheel',e=>{if(expanded())e.stopPropagation()})
}
