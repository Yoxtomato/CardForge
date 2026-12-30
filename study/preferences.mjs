import {shortcutNames,defaults,combo,bindingError,restoreBindings,matches} from './shortcuts.mjs'

const key = 'cardforge.operations.v1'
const speeds = { slow: .6, normal: 1, fast: 1.6 }
let options
try { options = JSON.parse(localStorage.getItem(key)) } catch {}
let drag = options?.drag !== false
let speed = Object.hasOwn(speeds, options?.speed) ? options.speed : 'normal'
let bindings=restoreBindings(options?.shortcuts)

export const matchesShortcut=(e,id)=>matches(bindings,e,id)
export const shortcutLabel=id=>bindings[id]

export const dragRootsEnabled = () => drag
export const zoomSpeed = () => speeds[speed]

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
      button.textContent=active?'请按键…':shortcutLabel(id)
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
  for(const [id,name] of Object.entries(shortcutNames)){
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
    list.append(caption,button)
  }
  labels()
  document.body.classList.toggle('rootDragOff',!drag)
  function sync() {
    toggle.checked = drag
    wheel.value = speed
  }
  function save() {
    drag = toggle.checked
    document.body.classList.toggle('rootDragOff',!drag)
    speed = wheel.value
    try {
      localStorage.setItem(key, JSON.stringify({ drag, speed, shortcuts:bindings }))
      message('已保存在本机')
    } catch {
      message('本机保存失败，更改仅本次有效',true)
    }
  }
  function showOperations(show) {
    cancel()
    $('operationsPanel').hidden = !show
    $('appearancePanel').hidden = show
    $('operationsTab').setAttribute('aria-pressed', String(show))
    $('appearanceTab').setAttribute('aria-pressed', String(!show))
  }
  $('workspaceSettings').onclick = () => {
    sync()
    showOperations(true)
    dialog.showModal()
  }
  $('operationsTab').onclick = () => showOperations(true)
  $('appearanceTab').onclick = () => showOperations(false)
  toggle.onchange = wheel.onchange = save
  $('resetPreferences').onclick = () => {
    recording=null
    bindings={...defaults}
    labels()
    toggle.checked = true
    wheel.value = 'normal'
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
