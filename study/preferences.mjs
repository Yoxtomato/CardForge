import {shortcutGroups,shortcutNames,defaults,combo,bindingError,restoreBindings,matches} from './shortcuts.mjs'

const key = 'cardforge.operations.v1'
const speeds = { slow: .6, normal: 1, fast: 1.6 }
const gestures = {right:'右键 + 滚轮',left:'左键 + 滚轮',shift:'Shift + 滚轮',ctrl:'Ctrl + 滚轮',alt:'Alt + 滚轮',off:'禁用'}
const panDefaults = {vertical:'right',horizontal:'left'}
const arrows={ArrowLeft:'←',ArrowRight:'→',ArrowUp:'↑',ArrowDown:'↓'}
function restorePan(stored){
  const pan={}
  for(const [axis,fallback] of Object.entries(panDefaults)){
    const {gesture,speed}=stored?.[axis]??{}
    pan[axis]={
      gesture:typeof gesture==='string'&&Object.hasOwn(gestures,gesture)?gesture:fallback,
      speed:Number.isInteger(speed)&&speed>=25&&speed<=300&&speed%25===0?speed:100
    }
  }
  if(pan.vertical.gesture!=='off'&&pan.vertical.gesture===pan.horizontal.gesture){
    pan.vertical.gesture=panDefaults.vertical
    pan.horizontal.gesture=panDefaults.horizontal
  }
  return pan
}
let options
try { options = JSON.parse(localStorage.getItem(key)) } catch {}
let drag = options?.drag !== false
let speed = Object.hasOwn(speeds, options?.speed) ? options.speed : 'normal'
let bindings=restoreBindings(options?.shortcuts)
let pan=restorePan(options?.pan)

export const matchesShortcut=(e,id)=>matches(bindings,e,id)
export const shortcutLabel=id=>bindings[id]

export const dragRootsEnabled = () => drag
export const zoomSpeed = () => speeds[speed]
export function wheelPan(e,buttons){
  const gesture=buttons&2?'right':buttons&1?'left':e.shiftKey?'shift':e.ctrlKey?'ctrl':e.altKey?'alt':null
  if(!gesture)return
  const vertical=pan.vertical.gesture===gesture
  if(!vertical&&pan.horizontal.gesture!==gesture)return
  // Shift can make Chromium report a vertical mouse wheel on the X axis.
  const delta=(e.deltaY||e.deltaX)*(vertical?pan.vertical.speed:pan.horizontal.speed)/100
  return {vertical,delta}
}

export function setupPreferences() {
  const $ = id => document.getElementById(id)
  const dialog = $('preferences')
  const toggle = $('dragRoots')
  const wheel = $('wheelSpeed')
  const status = $('prefStatus')
  const list = $('shortcutList')
  let recording=null
  function message(text,conflict=false){
    status.classList.toggle('conflict',conflict)
    status.textContent=text
  }
  function labels(){
    for(const button of list.querySelectorAll('button')){
      const id=button.dataset.shortcut
      const active=button===recording
      button.setAttribute('aria-pressed',String(active))
      button.textContent=active?'请按键…':shortcutLabel(id).replace(/Arrow(Left|Right|Up|Down)$/,key=>arrows[key])
    }
    for(const [id,el] of Object.entries({new:'newCard',undo:'undoCard',redo:'redoCard',fit:'fit',save:'saveNote',find:'findCard'})){
      $(el).title=shortcutNames[id]+' '+shortcutLabel(id)
    }
  }
  function cancel(){
    if(!recording)return
    recording=null
    labels()
    message('更改会自动保存在本机')
  }
  const filters=$('shortcutFilters')
  for(const {id,name} of [{id:'all',name:'全部'},...shortcutGroups]){
    const filter=document.createElement('button')
    filter.type='button'
    filter.dataset.category=id
    filter.textContent=name
    filter.setAttribute('aria-pressed',String(id==='all'))
    filter.onclick=()=>{
      cancel()
      for(const tab of filters.children)tab.setAttribute('aria-pressed',String(tab===filter))
      for(const group of list.children){
        group.hidden=id!=='all'&&group.dataset.category!==id
        group.firstElementChild.hidden=id!=='all'
      }
      list.scrollTop=0
    }
    filters.append(filter)
  }
  for(const {id,name,items} of shortcutGroups){
    const group=document.createElement('div')
    group.dataset.category=id
    group.setAttribute('role','group')
    group.setAttribute('aria-label',name)
    const title=document.createElement('h4')
    title.textContent=name
    group.append(title)
    for(const [key,label] of Object.entries(items))addShortcut(group,key,label)
    list.append(group)
  }
  function addShortcut(group,id,name){
    const caption=document.createElement('span')
    caption.textContent=name
    const button=document.createElement('button')
    button.dataset.shortcut=id
    button.type='button'
    button.setAttribute('aria-label','修改快捷键 · '+name)
    button.onclick=()=>{
      if(recording===button)return cancel()
      recording=button
      button.focus()
      labels()
      message('按下新快捷键，或按 Esc 取消')
    }
    button.onblur=()=>{if(recording===button)cancel()}
    group.append(caption,button)
  }
  labels()
  document.body.classList.toggle('rootDragOff',!drag)
  function sync() {
    toggle.checked = drag
    wheel.value = speed
    for(const [axis,{gesture,speed}] of Object.entries(pan)){
      $(axis+'Gesture').value=gesture
      $(axis+'Speed').value=speed
      $(axis+'Speed').disabled=gesture==='off'
      $(axis+'Percent').textContent=speed+'%'
    }
  }
  function save() {
    drag = toggle.checked
    document.body.classList.toggle('rootDragOff',!drag)
    speed = wheel.value
    try {
      localStorage.setItem(key, JSON.stringify({ drag, speed, shortcuts:bindings, pan }))
      message('已保存在本机')
    } catch {
      message('本机保存失败，更改仅本次有效',true)
    }
  }
  const tabs=dialog.querySelectorAll('.prefSidebar button')
  function showPanel(active) {
    cancel()
    for(const tab of tabs){
      $(tab.getAttribute('aria-controls')).hidden=tab!==active
      tab.setAttribute('aria-pressed',String(tab===active))
    }
    dialog.querySelector('.prefStatus').hidden=active===$('appearanceTab')
  }
  $('workspaceSettings').onclick = () => {
    sync()
    showPanel($('operationsTab'))
    dialog.showModal()
  }
  for(const tab of tabs)tab.onclick=()=>showPanel(tab)
  toggle.onchange = wheel.onchange = save
  for(const axis of Object.keys(panDefaults)){
    const select=$(axis+'Gesture'),range=$(axis+'Speed')
    for(const [value,label] of Object.entries(gestures))select.add(new Option(label,value))
    select.onchange=()=>{
      const other=axis==='vertical'?'horizontal':'vertical'
      if(select.value!=='off'&&pan[other].gesture===select.value)pan[other].gesture=pan[axis].gesture
      pan[axis].gesture=select.value
      sync()
      save()
    }
    range.oninput=range.onchange=()=>{
      if(pan[axis].speed===range.valueAsNumber)return
      pan[axis].speed=range.valueAsNumber
      $(axis+'Percent').textContent=range.value+'%'
      save()
    }
  }
  $('resetPreferences').onclick = () => {
    recording=null
    bindings={...defaults}
    labels()
    drag = true
    speed = 'normal'
    pan = restorePan()
    sync()
    save()
  }
  $('closePreferences').onclick = () => dialog.close()
  dialog.addEventListener('close',cancel)
  dialog.addEventListener('keydown', event=>{
    event.stopPropagation()
    if(!recording || event.key==='Tab')return
    event.preventDefault()
    if(event.key==='Escape')return cancel()
    if(event.repeat)return
    const value=combo(event)
    if(!value)return
    const id=recording.dataset.shortcut
    const error=bindingError(bindings,id,value)
    if(error)return message(error,true)
    bindings[id]=value
    recording=null
    labels()
    save()
  })
}
