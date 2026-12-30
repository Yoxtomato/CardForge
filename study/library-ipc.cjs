const { app, ipcMain, shell, clipboard, nativeImage } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { PortableLibrary } = require('./portable-library.cjs')
const { limit, dimensions, validSize } = require('./image-store.cjs')

module.exports = async function connect(win, file, pick, reveal = item => shell.showItemInFolder(item),
    open = async folder => { const error=await shell.openPath(folder);if(error)throw Error(error) },
    clipboardImage = () => clipboard.readImage(), clipboardText = () => clipboard.readText(),
    cardClipboard = clipboard) {
  const {imagePreview}=await import('./card-width.mjs')
  const demoPage=require('./demo-host.cjs').setupDemoHost(win)
  const root = process.env.CARDFORGE_DATA_DIR || path.join(__dirname,'..')
  const db = await PortableLibrary.open(file,path.join(root,'学习集'))
  const mcp = require('./mcp-bridge.cjs').bridge(win,db,path.dirname(file))
  const url = pathToFileURL(path.join(__dirname, 'index.html')).href
  function guard(event) {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame ||
        event.senderFrame?.url !== url) throw Error('来源不可用')
  }
  let chosen,watcher,watched,timer
  function stopWatch(){
    clearTimeout(timer)
    watcher?.close()
    watcher=watched=null
  }
  function watchCurrent(){
    const file=db.file
    if(file===watched)return
    stopWatch()
    if(!file)return
    try {
      watched=file
      watcher=fs.watch(file.folder,{recursive:true,persistent:false},(_,name)=>{
        if(watched!==file || /^学习集\.sqlite(?:-(?:journal|wal|shm))?$/i.test(name||''))return
        clearTimeout(timer)
        timer=setTimeout(()=>{
          if(file===db.file && !win.isDestroyed() && win.webContents.getURL()===url)
            win.webContents.send('library:filesChanged',db.id)
        },140)
      })
      watcher.on('error',()=>{if(watched===file)stopWatch()})
    } catch {stopWatch()} // Network drives can lack recursive notification support.
  }
  async function choose(title,defaultPath,action) {
    const result=await pick({title,defaultPath,properties:['openDirectory','createDirectory']})
    if(result.canceled)return null
    action(result.filePaths[0])
    return db.state()
  }
  let copied=null,summary=null
  function branchRows(id,ids){
    const wanted=new Set(ids)
    return db.cards(id).cards.filter(c=>{
      if(!wanted.has(c.id)&&!wanted.has(c.parent))return false
      wanted.add(c.id)
      return true
    })
  }
  function currentClip(){
    if(copied&&(clipboardText().replaceAll('\r\n','\n')!==copied.text||!cardClipboard.readHTML().includes(copied.marker)))copied=null
    return copied
  }
  const api = {
    cancelCut(){if(copied?.cut)copied=null},
    cutActive(){return !!currentClip()?.cut},
    copyCards(id,ids,offsets=null){
      const rows=[],source=branchRows(id,ids)
      let size=0
      if(offsets&&(!ids.length||ids.length>50||offsets.length!==ids.length||new Set(ids).size!==ids.length||
        ids.some((key,i)=>!source.some(c=>c.id===key)||!Number.isFinite(offsets[i]?.x)||!Number.isFinite(offsets[i]?.y))))
        throw Error('一次可剪切 1 至 50 个分支')
      for(const c of source){
        const png=!offsets&&c.image?db.image(id,c.id):null
        size+=(png?.length||0)+2*(c.title.length+c.body.length+(offsets?0:c.demoHtml?.length||0))
        if(size>96*1024*1024)throw Error('复制内容超过 96 MB，请分批复制')
        rows.push({...c,png})
      }
      if(!rows.length)throw Error('请先选择卡片')
      const text=rows.map(c=>[c.title,c.body,c.image?'[图片]':c.demoHtml?'[交互演示]':''].filter(Boolean).join('\n')).join('\n\n')
      // An unrelated clipboard item can have identical text (e.g. two
      // images). Only restore rich cards when our unique marker is present.
      const marker='cardforge-'+require('node:crypto').randomUUID()
      cardClipboard.write({text,html:'<!--'+marker+'--><pre>'+text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')+'</pre>'})
      copied={rows,text:text.replaceAll('\r\n','\n'),marker,cut:offsets&&{id,ids,offsets,source}}
      // An expired or cancelled cut leaves a text fallback on the clipboard.
      // Don't turn that fallback into a new note on a subsequent paste.
      summary=copied.text.length<=120050?copied.text:null
      return rows.length
    },
    pasteCards(id,point){
      const f=db.active(id)
      if(!currentClip())return null
      const cut=copied.cut
      if(cut){
        if(cut.id!==id)throw Error('剪切仅支持当前学习集，跨学习集请使用复制。原卡已保留')
        if(JSON.stringify(cut.source)!==JSON.stringify(branchRows(id,cut.ids))){
          copied=null
          throw Error('原分支已有变化，请重新剪切')
        }
        const ops=cut.ids.map((key,i)=>{
          if(point.parentId)return {type:'reparent',id:key,parentId:point.parentId}
          const x=point.x-110+cut.offsets[i].x,y=point.y-28+cut.offsets[i].y
          return cut.source.find(c=>c.id===key).parent===null
            ?{type:'position',id:key,x,y}:{type:'reparent',id:key,parentId:null,x,y}
        })
        // Move existing records in one transaction, preserving IDs and links.
        const result=f.notes.batch(f.internal,null,ops,{whole:true})
        copied=null
        return {...result,pasted:cut.ids,focusId:cut.ids[0]}
      }
      if(point.parentId)return null
      return require('./image-store.cjs').withImages(f,add=>f.notes.paste(f.internal,copied.rows,point,add))
    },
    mcpGrant:mcp.grant,
    mcpRespond:mcp.respond,
    cards:id=>db.cards(id),
    card:(id,action)=>db.card(id,action),
    image:(id,card)=>db.image(id,card),
    demoPage(id,code){db.active(id);return demoPage(code)},
    clipboardDemo(id){
      db.active(id)
      const text=clipboardText()
      if(!text.trim()||clipboardImage()?.isEmpty()===false)return ''
      if(summary!==null&&text.replaceAll('\r\n','\n')===summary)return ''
      summary=null
      if(text.length>120050)throw Error('一次最多粘贴约 12 万个字符，请分段粘贴')
      return text
    },
    pasteImage(id,bytes,point) {
      db.active(id)
      if(!Number.isFinite(point?.x)||!Number.isFinite(point?.y))throw Error('请在画布上粘贴图片')
      let source
      if(bytes===null)source=clipboardImage()
      else {
        if(!(bytes instanceof Uint8Array)||bytes.length>limit)throw Error('图片不能超过 32 MB')
        const data=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength)
        if(data[0]===137)dimensions(data)
        source=nativeImage.createFromBuffer(data)
      }
      if(!source || source.isEmpty())throw Error('没有可粘贴的图片，请先复制图片或截图')
      const {width,height}=source.getSize()
      if(!validSize(width,height))throw Error('图片尺寸过大，请缩小后再粘贴')
      const png=source.toPNG()
      // A clipboard position is the centre of the image, in canvas coordinates.
      const {cardWidth:w,cardHeight:h}=imagePreview(width,height)
      return db.pasteImage(id,png,{x:point.x-w/2,y:point.y-h/2})
    },
    state:()=>db.state(),
    archive(id,restore){db.archive(id,restore===true);return db.state()},
    select(id){db.select(id);return db.state()},
    openStudy:()=>choose('打开含有“学习集.sqlite”的学习集文件夹',db.defaultRoot,dir=>db.openStudy(dir)),
    defaultRoot:()=>choose('选择新建学习集的默认存储位置',db.defaultRoot,dir=>db.setDefaultRoot(dir)),
    relocate:id=>choose('选择新的上级目录，将复制整个学习集并保留原文件夹',path.dirname(db.entry(id).folder),dir=>db.relocate(id,dir)),
    async openFolder(id) {
      const folder=db.entry(id).folder
      if(!fs.statSync(folder,{throwIfNoEntry:false})?.isDirectory())return false
      await open(folder)
      return true
    },
    files:id=>db.files(id),
    revealFile(id,rel){reveal(db.member(id,rel));return true},
    includeFile(id,rel){db.add(id,[db.member(id,rel)]);return db.state()},
    reveal(id,bookId){
      const item=db.book(id,bookId).path
      if (!fs.statSync(item, {throwIfNoEntry:false})?.isFile()) return false
      reveal(item)
      return true
    },
    async folder(id) {
      const defaultPath = chosen || db.defaultRoot
      const result = await pick({ title: '选择学习集文件夹', defaultPath, properties: ['openDirectory'] })
      if (result.canceled) return null
      chosen = result.filePaths[0]
      return { path: chosen, name: path.basename(chosen) }
    },
    create(name, folder, include) {
      if (folder!==null && (!chosen || chosen !== folder)) throw Error('请重新选择文件夹')
      db.create(name, folder, include === true)
      chosen = null
      return db.state()
    },
    settings(id,name){db.settings(id,name);return db.state()},
    async add(id) {
      const result = await pick({ title: '添加 PDF 到学习集', defaultPath: db.active(id).folder,
        properties: ['openFile','multiSelections'], filters: [{ name: 'PDF 文档', extensions: ['pdf'] }] })
      if (result.canceled) return null
      db.add(id, result.filePaths)
      return db.state()
    },
    async relink(id, bookId) {
      const result = await pick({ title: '重新定位原来的 PDF', defaultPath: db.active(id).folder,
        properties: ['openFile'], filters: [{ name: 'PDF 文档', extensions: ['pdf'] }] })
      if (result.canceled) return null
      db.relink(id, bookId, result.filePaths[0])
      return db.state()
    },
    remove(id, bookId) { db.remove(id, bookId); return db.state() },
    bytes: (id, bookId) => db.bytes(id, bookId),
    save: (id, view, bookId, position) => db.save(id, view, bookId, position)
  }
  for (const [method, action] of Object.entries(api)) {
    ipcMain.handle('library:' + method, async (event, ...args) => {
      guard(event)
      try {return await action(...args)}
      finally {if(!win.isDestroyed()){mcp.sync();watchCurrent()}}
    })
  }
  // During shutdown the renderer can't wait for an asynchronous reply.
  ipcMain.on('library:finishCard',(event,id,action)=>{
    try {
      guard(event)
      if (!['create','edit'].includes(action.type)) throw Error('无效卡片操作')
      db.card(id,action)
      event.returnValue=true
    } catch(e) { console.error(e); event.returnValue=false }
  })
  ipcMain.on('library:finish', (event, ...args) => {
    try { guard(event); api.save(...args); event.returnValue = true }
    catch (e) { console.error(e); event.returnValue = false }
  })
  win.on('closed', () => { stopWatch();db.close() })
}
