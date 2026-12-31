export const shortcutGroups = [
  {id:'canvas',name:'画布操作',items:{
    fit:'显示全图', find:'查找卡片', undo:'撤销', redo:'重做'
  }},
  {id:'edit',name:'卡片编辑',items:{
    new:'新建独立卡片', edit:'编辑选中卡片', save:'完成编辑', copy:'复制卡片',
    cut:'剪切卡片', paste:'粘贴卡片、图片或演示', delete:'删除卡片'
  }},
  {id:'layout',name:'卡片排布',items:{
    widthWidest:'所选卡片同宽 · 最宽', widthDefault:'所选卡片同宽 · 标准', widthNarrowest:'所选卡片同宽 · 最窄',
    alignLeft:'所选根卡片 · 向左靠齐', alignRight:'所选根卡片 · 向右靠齐',
    alignUp:'所选根卡片 · 向上靠齐', alignDown:'所选根卡片 · 向下靠齐'
  }}
]
export const shortcutNames=Object.assign({},...shortcutGroups.map(group=>group.items))
export const defaults = Object.freeze({
  new:'Ctrl+N', edit:'F2', save:'Ctrl+Enter', copy:'Ctrl+C',paste:'Ctrl+V',delete:'Delete',
  cut:'Ctrl+X', find:'Ctrl+F', undo:'Ctrl+Z', redo:'Ctrl+Y', fit:'Ctrl+0',
  widthWidest:'Ctrl+Alt+1', widthDefault:'Ctrl+Alt+2', widthNarrowest:'Ctrl+Alt+3',
  alignLeft:'Ctrl+Alt+ArrowLeft', alignRight:'Ctrl+Alt+ArrowRight',
  alignUp:'Ctrl+Alt+ArrowUp', alignDown:'Ctrl+Alt+ArrowDown'
})

const supported = /^(?:(?:Ctrl\+(?:Alt\+)?|Alt\+)(?:Shift\+)?(?:[A-Z0-9]|Enter|Space|Arrow(?:Left|Right|Up|Down)|F(?:[1-9]|1[0-2]))|(?:Shift\+)?F(?:[1-9]|1[0-2]))$/
const reserved = new Set(['Alt+F4','Alt+Space','Ctrl+W','Ctrl+R','Ctrl+Shift+R','Ctrl+Shift+I','Ctrl+Shift+W'])

export function combo(event) {
  if(event.isComposing || event.keyCode===229 || event.metaKey)return ''
  let key=event.key
  if(!key || ['Control','Alt','Shift','Meta'].includes(key))return ''
  if(/^Digit\d$/.test(event.code))key=event.code.slice(-1)
  if(key===' ')key='Space'
  if(key.length===1)key=key.toUpperCase()
  return [event.ctrlKey&&'Ctrl',event.altKey&&'Alt',event.shiftKey&&'Shift',key].filter(Boolean).join('+')
}

export function bindingError(bindings,id,value) {
  if(value!=='Delete'&&!supported.test(value))return '请使用 Delete、F1–F12 或 Ctrl、Alt 与方向键、字母、数字等组合'
  if(reserved.has(value))return '该组合键由系统或窗口使用，请换一组'
  const conflict=Object.keys(defaults).find(other=>id!==other && bindings[other]===value)
  if(conflict)return '已用于「'+shortcutNames[conflict]+'」，请换一组'
  return ''
}

export function restoreBindings(stored) {
  if(!stored || typeof stored!=='object')return {...defaults}
  const bindings={...defaults}
  for(const id of Object.keys(defaults))if(typeof stored[id]==='string')bindings[id]=stored[id]
  // Do not displace custom bindings when upgrading from an older version.
  for(const id of ['copy','cut','find','widthWidest','widthDefault','widthNarrowest']){
    if(stored[id]||!Object.keys(bindings).some(other=>other!==id&&bindings[other]===defaults[id]))continue
    const k=defaults[id].slice(-1)
    bindings[id]=['Ctrl+Shift+'+k,'Ctrl+Alt+'+k,...Array.from({length:12},(_,i)=>'F'+(i+1))]
      .find(key=>!Object.values(bindings).includes(key))
  }
  if(Object.keys(defaults).some(id=>bindingError(bindings,id,bindings[id])))return {...defaults}
  return bindings
}

export function matches(bindings,event,id) {
  const key=combo(event)
  if(id==='redo' && key==='Ctrl+Shift+Z' && bindings.redo===defaults.redo)
    return !Object.values(bindings).includes(key)
  return key===bindings[id]
}
