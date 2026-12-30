import { setupPreferences } from './preferences.mjs'

const $ = id => document.getElementById(id)
const api = window.library
function add(parent, tag, text, className) {
  const el = document.createElement(tag)
  el.textContent = text
  if (className) el.className = className
  parent.append(el)
  return el
}
let noticeTimer
export function notify(message) {
  $('notice').hidden = false
  $('notice').textContent = String(message).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { $('notice').hidden = true }, 4600)
}
export function showList(open) {
  if ($('list').hidden === !open) return
  $('list').hidden = !open
  document.body.classList.toggle('workspaceOpen', open)
  $('files').title = open ? '收起工作区' : '展开工作区'
  $('files').setAttribute('aria-expanded', String(open))
  window.dispatchEvent(new Event('workspace-resize'))
}
function icon(parent, id) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns,'svg')
  const use = document.createElementNS(ns,'use')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  use.setAttribute('href','#' + id)
  svg.append(use)
  parent.append(svg)
}
function showMenu(menu, e) {
  e.preventDefault()
  menu.hidden = false
  menu.style.left = Math.min(innerWidth - menu.offsetWidth - 6, e.clientX) + 'px'
  menu.style.top = Math.min(innerHeight - menu.offsetHeight - 6, e.clientY) + 'px'
  menu.querySelector('button:enabled')?.focus({preventScroll:true})
}

// All filenames, study titles and paths arrive as text. Only native pickers grant new file references.
export function setupLibrary({ current, transact, chooseBook }) {
  const editor = $('editor')
  const list = $('list')
  let editing, folder, autoName, pendingRemoval, catalog
  const picker = $('catalog')
  const filter = $('findStudy')
  const fileMenu = $('fileMenu')
  const rows = $('bookList')
  const search = $('workspaceSearch')
  const collapsed = new Set()
  const searchCollapsed = new Set()
  let trash=false, target
  const popup=$('studyMenu')
  $('trashToggle').onclick=()=>{trash=!trash;filter.value='';renderCatalog()}
  $('emptyLibrary').onclick=()=>$('lang').click()
  async function openFolder(id) {
    dismiss()
    try {
      if (await api.openFolder(id) === false) notify('找不到学习集文件夹')
    } catch (e) { notify(e.message) }
  }
  setupPreferences()
  $('openFolder').onclick=()=>openFolder(target.id)
  $('renameStudy').onclick=()=>edit(target)
  $('relocateStudy').onclick=async()=>{
    const id = target.id
    popup.hidden = true
    if (await transact(()=>api.relocate(id))) notify('已切换到新位置，原文件夹已保留')
  }
  $('defaultRoot').onclick=async()=>{
    if (await transact(()=>api.defaultRoot())) notify('已更新默认存储位置。已有学习集的位置不变。')
  }
  $('deleteStudy').onclick=()=>{
    popup.hidden=true
    $('removeTitle').textContent=target.name
    $('removeStudy').showModal()
  }
  $('keepStudy').onclick=()=>$('removeStudy').close()
  $('confirmStudy').onclick=()=>{
    $('removeStudy').close()
    const id=target.id
    transact(()=>api.archive(id,false))
  }
  function dismiss() {
    popup.hidden=true
    picker.hidden = fileMenu.hidden = true
    $('lang').setAttribute('aria-expanded','false')
  }
  function choose(id) {
    dismiss()
    if (id !== catalog.selected) transact(() => api.select(id))
  }
  function renderCatalog() {
    const list = $('studyResults')
    list.replaceChildren()
    const query = filter.value.trim().toLowerCase()
    popup.hidden=true
    $('trashToggle').hidden=!catalog.deleted.length
    $('trashToggle').textContent=trash?'‹ 返回我的学习集':'最近删除 · '+catalog.deleted.length
    const matches = (trash?catalog.deleted:catalog.catalog).filter(s =>
      (s.name + ' ' + s.folder).toLowerCase().includes(query))
    add(list,'h3',trash?'最近删除 · 点击恢复':'我的学习集')
    for (const item of matches) {
      const entry = add(list, 'button', '', 'studyEntry')
      entry.dataset.study = item.id
      entry.setAttribute('aria-current', String(item.id === catalog.selected))
      const info = add(entry, 'span', '')
      add(info,'b',item.name)
      add(info,'small',item.folder)
      entry.title = item.folder
      if(trash){
        add(entry,'small','恢复')
        entry.onclick=()=>transact(()=>api.archive(item.id,true))
      }else{
        add(entry,'small',item.missing ? '找不到文件夹' : item.count + ' 份 PDF',item.missing ? 'missing' : '')
        entry.onclick = () => choose(item.id)
        entry.oncontextmenu=e=>{
          target=item
          $('openFolder').disabled = $('renameStudy').disabled = $('relocateStudy').disabled = !!item.missing
          showMenu(popup,e)
        }
      }
    }
    if (!matches.length) add(list,'p', query ? '没有匹配的学习集' : '还没有学习集，点击上方「＋ 新建学习集」开始。')
  }
  $('lang').onclick = () => {
    if (!picker.hidden) return dismiss()
    filter.value = ''
    trash=false
    renderCatalog()
    picker.hidden = false
    $('lang').setAttribute('aria-expanded','true')
    filter.focus()
  }
  filter.oninput = () => renderCatalog()
  filter.onkeydown = e => {
    if (!e.isComposing && e.key === 'Enter') $('studyResults').querySelector('button')?.click()
    if (e.key === 'ArrowDown') { e.preventDefault(); $('studyResults').querySelector('button')?.focus() }
  }
  $('createHere').onclick = () => edit(null)
  $('browseFolder').onclick = () => transact(()=>api.openStudy())
  function context(e) {
    const row = e.target.closest('[data-path]')
    const id = row?.dataset.book || (e.target.closest('#reader') && $('doc').value)
    const path = row?.dataset.path
    if (!current() || (!path && !id)) return
    const studyId = current().id
    $('revealPdf').textContent = id ? '打开 PDF 所在位置' : '在资源管理器中显示'
    $('revealPdf').onclick = () => reveal(studyId,id,path)
    showMenu(fileMenu,e)
  }
  list.oncontextmenu = $('reader').oncontextmenu = context
  async function reveal(studyId,id,path) {
    fileMenu.hidden = true
    try {
      const result = id ? await api.reveal(studyId,id) : await api.revealFile(studyId,path)
      if (result === false) notify(id ? '找不到原文件，请重新关联 PDF' : '找不到文件，请刷新工作区')
    } catch(e) { notify(e.message) }
  }
  window.addEventListener('blur', () => { fileMenu.hidden = popup.hidden = true })
  function updateFolder(value) {
    folder = value || null
    $('folderName').textContent = folder || catalog.defaultRoot
    $('folderName').title = folder || ''
    $('folderLabel').textContent = editing ? '学习集文件夹' : folder ? '所选文件夹' : '默认存储位置'
    $('pickFolder').hidden = !!editing
    $('useDefault').hidden = !!editing || !folder
    $('scanOption').hidden = !!editing || !folder
    $('folderHelp').textContent = editing
      ? '重命名会保留原文件夹。如需更改存储位置，请在学习集列表中右键点击此学习集。'
      : folder
        ? '学习集将直接保存在所选文件夹内。'
        : '只填名称会自动创建同名文件夹。也可以直接选择文件夹，用文件夹名作为学习集名称。'
  }
  function edit(study) {
    dismiss()
    editing = study
    autoName = ''
    $('editorTitle').textContent = study ? '重命名学习集' : '新建学习集'
    $('studyName').value = study?.name || ''
    updateFolder(study?.folder)
    $('scan').checked = true
    $('saveStudy').textContent = study ? '保存' : '创建'
    $('formError').textContent = ''
    editor.showModal()
    $('studyName').focus()
  }
  $('settings').onclick = () => edit(current())
  $('useDefault').onclick = () => updateFolder(null)
  $('cancelStudy').onclick = () => editor.close()
  $('pickFolder').onclick = async () => {
    try {
      const result = await api.folder()
      if (!result) return
      updateFolder(result.path)
      const name = $('studyName')
      if (!name.value.trim() || name.value === autoName) {
        autoName = name.value = result.name.slice(0, 80)
      }
      $('formError').textContent = ''
    } catch (e) { $('formError').textContent = e.message }
  }
  $('studyForm').onsubmit = async event => {
    event.preventDefault()
    const name = $('studyName').value.trim()
    if (!name) {
      $('formError').textContent = '请输入学习集名称'
      return
    }
    $('saveStudy').disabled = true
    try {
      const ok = await transact(() => editing ? api.settings(editing.id, name)
        : api.create(name, folder, !!folder && $('scan').checked))
      if (ok) editor.close()
    } finally { $('saveStudy').disabled = false }
  }
  const addPdfs = () => transact(() => api.add(current().id))
  const relink = id => transact(() => api.relink(current().id, id))
  $('addPdf').onclick = $('workspaceAdd').onclick = addPdfs
  $('coverDocs').onclick = () => current().books.length ? showList(list.hidden) : addPdfs()
  $('keep').onclick = () => $('detach').close()
  $('confirmRemove').onclick = async () => {
    $('detach').close()
    if (await transact(() => api.remove(current().id, pendingRemoval))) notify('已从学习集移除，原文件已保留')
  }
  document.addEventListener('pointerdown', e => {
    if (!e.target.closest('#studyMenu'))popup.hidden=true
    if (!e.target.closest('#lang,#catalog,#fileMenu,#studyMenu')) dismiss()
  })
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.isComposing || document.querySelector('dialog[open]')) return
    if (!popup.hidden) popup.hidden = true
    else dismiss()
  })

  function setPicker(state) {
    if (catalog?.selected !== state.selected) {
      search.value = ''
      collapsed.clear()
      searchCollapsed.clear()
      rows.replaceChildren()
      rows.scrollTop = 0
    }
    catalog = state
    $('rootPath').textContent = $('rootPath').title = state.defaultRoot
    $('lang').value = state.selected
    const study = state.current
    $('lang').title = study?.folder || '切换学习集'
    $('studyTitle').textContent = study?.name || '我的学习集'
    document.title = $('studyTitle').textContent + ' · CardForge'
    if (!study) showList(false)
    for (const id of ['settings','addPdf','cover','pageLabel']) $(id).hidden = !study
    for (const id of ['outlineToggle','branchTools','hint']) $(id).hidden = !study?.tutorial
    $('kind').textContent = study?.tutorial ? '教学笔记' : ''
    $('outline').hidden = true
    $('outlineToggle').classList.remove('on')
  }
  function renderBooks() {
    const study = current()
    $('coverName').textContent = study.name
    $('coverDocs').textContent = study.books.length ? study.books.length + ' 份文档' : '＋ 添加 PDF'
    const select = $('doc')
    select.replaceChildren()
    select.disabled = !study.books.length
    if (!study.books.length) add(select, 'option', '暂无文档').value = ''
    const names = new Set(), duplicates = new Set()
    for (const { name } of study.books) {
      if (names.has(name)) duplicates.add(name)
      names.add(name)
    }
    for (const book of study.books) {
      const parent = book.path.split(/[\\/]/).at(-2)
      const option = add(select, 'option', book.name + (duplicates.has(book.name) ? '  ·  ' + parent : ''))
      option.value = book.id
      option.selected = book.id === study.activeId
      option.title = book.path
    }
    renderTree()
  }

  // Paths are relative to the current study. Detached files remain visible on disk.
  function renderTree(focusFolder) {
    const study = current()
    if (!study) return
    const query = search.value.trim().toLowerCase().replaceAll('\\','/')
    const closed = query ? searchCollapsed : collapsed
    const folders = new Map()
    function folderAt(path) {
      if (!folders.has(path)) {
        const branch = {path, children:[], files:[]}
        folders.set(path,branch)
        if (path) folderAt(parentOf(path)).children.push(branch)
      }
      return folders.get(path)
    }
    const parentOf = path => path.substring(0,path.lastIndexOf('/'))
    const matches = path => path.toLowerCase().includes(query)
    const root = folderAt('')
    const attached = new Set()
    for (const book of study.books) {
      const path = book.relativePath || book.name
      attached.add(path.toLowerCase())
      if (matches(path) || matches(book.name)) folderAt(parentOf(path)).files.push({ path, book })
    }
    for (const entry of study.files) {
      if (!matches(entry.path)) continue
      if (entry.directory) folderAt(entry.path)
      else if (!attached.has(entry.path.toLowerCase())) folderAt(parentOf(entry.path)).files.push(entry)
    }
    $('collapseAll').disabled = folders.size <= 1
    $('collapseAll').onclick = () => {
      for (const path of folders.keys()) if (path) closed.add(path)
      renderTree()
    }
    const fragment = document.createDocumentFragment()
    function draw(branch,depth) {
      for (const child of branch.children) {
        const expanded = !closed.has(child.path)
        const button = add(fragment,'button','','folderRow')
        button.dataset.path = button.title = child.path
        button.setAttribute('aria-expanded',String(expanded))
        button.style.setProperty('--depth',depth)
        icon(button,'arrowIcon')
        icon(button,'folderIcon')
        add(button,'span',child.path.split('/').at(-1))
        button.onclick = () => {
          if (expanded) closed.add(child.path)
          else closed.delete(child.path)
          renderTree(child.path)
        }
        if (expanded) {
          if (!child.children.length && !child.files.length) {
            add(fragment,'div','空文件夹','emptyFolder').style.setProperty('--depth',depth+1)
          }
          draw(child,depth+1)
        }
      }
      for (const {path,book} of branch.files) {
        const row = add(fragment,'div','',book ? 'bookRow' : 'fileRow')
        row.dataset.path = path
        row.style.setProperty('--depth',depth)
        const button = add(row,'button','','fileName')
        const name = path.split('/').at(-1)
        icon(button,'docIcon')
        add(button,'strong',book?.name || name)
        if (!book) {
          button.title = '在资源管理器中显示\n' + path
          button.onclick = () => reveal(study.id,null,path)
          if (/\.pdf$/i.test(name)) {
            const include = add(row,'button','加入','include')
            include.title = '将这份 PDF 加入学习集'
            include.onclick = () => transact(() => api.includeFile(study.id,path))
          }
          continue
        }
        row.dataset.book = book.id
        row.classList.toggle('selected',book.id === study.activeId)
        button.setAttribute('aria-current',String(book.id === study.activeId))
        button.title = book.path
        button.onclick = () => chooseBook(book)
        if (book.missing) {
          button.title = '找不到原文件\n' + book.path
          row.classList.add('missing')
          add(row,'button','重新关联','relink').onclick = () => relink(book.id)
        } else {
          add(button,'small','第 ' + book.position.page + ' 页','progress')
        }
        const remove = add(row,'button','×','remove')
        remove.title = '从学习集移除，保留原文件'
        remove.setAttribute('aria-label','移除 ' + book.name)
        remove.onclick = () => {
          pendingRemoval = book.id
          $('detachName').textContent = book.name
          $('detachName').title = book.path
          $('detach').showModal()
        }
      }
    }
    draw(root,0)
    if (!fragment.childElementCount) add(fragment,'p',query ? '未找到匹配项' : '文件夹为空','noFiles')
    rows.replaceChildren(fragment)
    if (focusFolder) rows.querySelector('.folderRow[data-path="' + CSS.escape(focusFolder) + '"]')?.focus({preventScroll:true})
  }
  search.oninput = () => {
    searchCollapsed.clear()
    rows.scrollTop = 0
    renderTree()
  }
  search.onkeydown = e => {
    if (e.isComposing) return
    if (e.key === 'Enter') rows.querySelector('.bookRow .fileName')?.click()
    if (e.key === 'ArrowDown') { e.preventDefault(); rows.querySelector('button')?.focus() }
  }
  let refreshNumber=0
  async function refreshFiles() {
    const study = current()
    if (!study || list.hidden) return
    const request=++refreshNumber
    try {
      const files = await api.files(study.id)
      if (study !== current() || request!==refreshNumber) return
      study.files = files
      const available = new Set(files.filter(f => !f.directory).map(f => f.path.toLowerCase()))
      for (const book of study.books) {
        if (book.relativePath) book.missing = !available.has(book.relativePath.toLowerCase())
      }
      renderTree()
    } catch (e) { if (study === current()) notify(e.message) }
  }
  $('refreshFiles').onclick = refreshFiles
  api.onFilesChanged(id=>{if(current()?.id===id)refreshFiles()})
  window.addEventListener('focus',refreshFiles)
  window.addEventListener('workspace-resize', refreshFiles)
  window.addEventListener('study-image-saved', refreshFiles)
  function readerMessage(book, error) {
    const scroll = $('pages')
    scroll.replaceChildren()
    const box = add(scroll, 'div', '', 'emptyReader')
    if (!book) {
      add(box, 'b', '还没有文档')
      add(box, 'button', '＋ 添加 PDF', 'primary').onclick = addPdfs
    } else if (error) {
      add(box, 'b', book.missing ? '找不到原文件' : '无法打开这份 PDF')
      add(box, 'p', book.path)
      if (!book.missing) add(box, 'p', error.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''))
      add(box, 'button', '重新关联 PDF', 'primary relink').onclick = () => relink(book.id)
    } else add(box, 'span', '正在打开文档…')
  }
  function progress(page) {
    $('pageLabel').textContent = page ? '第 ' + page + ' 页' : ''
    const detail = list.querySelector('.selected .progress')
    if (page && detail) detail.textContent = detail.textContent.replace(/^第 \d+ 页/, '第 ' + page + ' 页')
  }
  return { setPicker, renderBooks, readerMessage, progress, dismiss }
}
