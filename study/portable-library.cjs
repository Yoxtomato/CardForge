const path = require('node:path')
const fs = require('node:fs')
const { randomUUID } = require('node:crypto')
const { DatabaseSync, backup } = require('node:sqlite')
const { title, directory, createFolder, key } = require('./library.cjs')
const { DB_NAME, importPDF, listFiles, resolveMember, copyStudyFiles } = require('./portable-files.cjs')
const { StudyFile, initialize, inspect, guides } = require('./study-file.cjs')
const { saveImage, readImage } = require('./image-store.cjs')

function checkedDirectory(folder) {
  const dir = directory(folder)
  if (fs.lstatSync(dir).isSymbolicLink()) throw Error('学习集文件夹不能是链接')
  return fs.realpathSync.native(dir)
}
function contains(root, dir) {
  const relative=path.relative(root,dir)
  return !path.isAbsolute(relative) && relative!=='..' && !relative.startsWith('..'+path.sep)
}
function writableName(name) {
  const safe=name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[ .]+$/,'')
  return !safe || /^(con|conin\$|conout\$|prn|aux|nul|(?:com|lpt)[0-9¹²³]) *(\.|$)/i.test(safe)?'学习集_'+safe:safe
}

async function snapshot(file) {
  if(!fs.existsSync(file))return {}
  const folder=path.join(path.dirname(file),'迁移备份')
  fs.mkdirSync(folder,{recursive:true})
  const copy=path.join(folder,'study-library-'+Date.now()+'-'+randomUUID().slice(0,8)+'.sqlite')
  const original=new DatabaseSync(file,{readOnly:true})
  try {
    original.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
    if(original.prepare('PRAGMA user_version').get().user_version!==1)throw Error('旧库版本不支持自动迁移')
    await backup(original,copy)
  } finally { original.close() }
  const db=new DatabaseSync(copy)
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA journal_mode=DELETE; PRAGMA query_only=ON')
    if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok' || db.prepare('PRAGMA foreign_key_check').get())
      throw Error('旧库备份未通过完整性校验')
    const rows=table=>db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table)
      ? db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all() : []
    return {copy,studies:rows('studies'),books:rows('books'),cards:rows('cards'),
      deleted:new Set(rows('deleted_studies').map(s=>s.id)),selected:rows('session')[0].selected}
  } finally {db.close()}
}

// The index is disposable on another computer. It contains only local paths,
// cached menu labels, soft deletion and preferences. A file's internal study ID
// is independent from the local catalog ID, so two copies can coexist.
class PortableLibrary {
  static async open(legacy,root) {
    fs.mkdirSync(path.dirname(legacy),{recursive:true})
    const lib=new PortableLibrary(path.join(path.dirname(legacy),'study-index.sqlite'))
    try {
      if(!lib.index.prepare('SELECT 1 FROM preferences').get())
        lib.migrate(await snapshot(legacy),path.resolve(root))
      lib.resume(lib.index.prepare('SELECT selected FROM preferences').get().selected)
      return lib
    } catch(e){lib.close();throw e}
  }
  constructor(file) {
    this.index=new DatabaseSync(file)
    this.histories=new Map()
    this.index.exec(`
      PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=2000; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS preferences (id INTEGER PRIMARY KEY CHECK(id=1),selected TEXT,root TEXT,backup TEXT);
      CREATE TABLE IF NOT EXISTS catalog (id TEXT PRIMARY KEY, internal TEXT NOT NULL, folder TEXT NOT NULL,
        path_key TEXT UNIQUE NOT NULL, name TEXT NOT NULL, tutorial TEXT, count INTEGER, deleted INTEGER NOT NULL);
    `)
  }
  register(id,folder,info,deleted=false) {
    this.index.prepare('INSERT INTO catalog VALUES(?,?,?,?,?,?,?,?)').run(id,info.internal,folder,key(folder),
      info.name,info.tutorial,info.count,Number(deleted))
  }
  migrate({copy,studies=[],books=[],cards=[],deleted=new Set(),selected='zh'},root) {
    this.index.exec('BEGIN IMMEDIATE')
    try {
      const ids=new Set([...studies.map(s=>s.id),...Object.keys(guides)])
      for(const id of ids) {
        const tutorial=Object.hasOwn(guides,id)?id:null
        const existing=studies.find(s=>s.id===id)
        const name=!existing ? guides[id] : tutorial && existing.name===id
          ? '旧版教学集 ('+id+')' : title(existing.name)
        const folder=createFolder(root,writableName(name))
        const info=initialize(folder,{id,name,tutorial,existing,
          books:books.filter(b=>b.study===id),cards:cards.filter(c=>c.study===id)})
        this.register(id,folder,info,deleted.has(id))
      }
      this.index.prepare('INSERT INTO preferences VALUES(1,?,?,?)').run(selected,root,copy??null)
      this.index.exec('COMMIT')
    }catch(e){this.index.exec('ROLLBACK');throw e}
  }
  get defaultRoot(){return this.index.prepare('SELECT root FROM preferences').get().root}
  get backupPath(){return this.index.prepare('SELECT backup FROM preferences').get().backup}
  entry(id) {
    const row=this.index.prepare('SELECT * FROM catalog WHERE id=?').get(id)
    if(!row)throw Error('找不到学习集')
    return row
  }
  active(id) {
    if(!this.file || this.id!==id)throw Error('学习集已切换，请重新选择')
    return this.file
  }
  detach() {
    if(this.file) {
      this.histories.set(this.id,this.file.notes.histories)
      this.file.close()
    }
    this.id=''
    this.file=null
  }
  close(){this.detach();this.index.close()}
  resume(selected) {
    if(selected) {
      const rows=this.index.prepare('SELECT id FROM catalog WHERE deleted=0 ORDER BY id=? DESC,rowid').all(selected)
      for(const row of rows) {
        try {this.select(row.id);return}
        catch(e){console.warn('无法自动打开学习集',e.message)}
      }
    }
    this.detach()
  }
  select(id) {
    const row=this.entry(id)
    if(row.deleted)throw Error('学习集已删除')
    const file=new StudyFile(row.folder)
    try {
      if(file.internal!==row.internal)throw Error('学习集文件已替换，请重新打开文件夹')
      listFiles(row.folder)
      this.index.prepare('UPDATE catalog SET name=?,count=?,tutorial=? WHERE id=?').run(file.name,file.count,file.tutorial,id)
      this.index.prepare('UPDATE preferences SET selected=?').run(id)
    }catch(e){file.close();throw e}
    this.detach()
    this.file=file
    this.id=id
    if(this.histories.has(id)) file.notes.histories=this.histories.get(id)
  }
  catalog(includeDeleted=false) {
    return this.index.prepare('SELECT id,name,folder,tutorial,count,deleted FROM catalog WHERE deleted=0 OR ?=1 ORDER BY rowid').all(Number(includeDeleted))
      .map(r=>({...r,missing:!fs.existsSync(path.join(r.folder,DB_NAME))}))
  }
  state() {
    const rows=this.catalog(true)
    const catalog=rows.filter(r=>!r.deleted)
    return {selected:this.id,defaultRoot:this.defaultRoot,catalog,sets:catalog.filter(r=>!r.tutorial),
      deleted:rows.filter(r=>r.deleted),current:this.file?.describe(this.id)??null}
  }
  archive(id,restore=false) {
    const row=this.entry(id)
    if(!!row.deleted!==restore)throw Error('学习集状态已变化')
    this.index.prepare('UPDATE catalog SET deleted=? WHERE id=?').run(Number(!restore),id)
    if(restore){
      try{this.select(id)}catch(e){this.index.prepare('UPDATE catalog SET deleted=1 WHERE id=?').run(id);throw e}
    }else if(this.id===id){
      this.resume(id)
      this.index.prepare('UPDATE preferences SET selected=?').run(this.id)
    }
  }
  openStudy(folder) {
    folder=checkedDirectory(folder)
    const info=inspect(folder)
    const row=this.index.prepare('SELECT id,deleted FROM catalog WHERE path_key=?').get(key(folder))
    if(row)return row.deleted?this.archive(row.id,true):this.select(row.id)
    const id=this.index.prepare('SELECT 1 FROM catalog WHERE id=?').get(info.internal)?randomUUID():info.internal
    this.register(id,folder,info)
    try{this.select(id)}catch(e){this.index.prepare('DELETE FROM catalog WHERE id=?').run(id);throw e}
  }
  outside(dir,allowParent=false) {
    for(const {folder} of this.index.prepare('SELECT folder FROM catalog').all())
      if(contains(folder,dir)||(!allowParent&&contains(dir,folder)))throw Error('请选择与已有学习集分开的目录')
  }
  create(name,folder=null,include=false) {
    const manual=!!folder
    if(manual)folder=checkedDirectory(folder)
    name=title(name?.trim() || (manual?path.basename(folder):''))
    if(!manual)folder=createFolder(this.defaultRoot,name)
    this.outside(folder)
    const id=randomUUID()
    const info=initialize(folder,{id,name,include:manual&&include})
    this.register(id,folder,info)
    this.select(id)
  }
  setDefaultRoot(folder) {
    const root=checkedDirectory(folder)
    this.outside(root,true)
    this.index.prepare('UPDATE preferences SET root=?').run(root)
  }
  relocate(id,parent) {
    const row=this.entry(id)
    if(row.deleted)throw Error('请先恢复学习集')
    parent=checkedDirectory(parent)
    this.outside(parent,true)
    const dest=createFolder(parent,writableName(row.name))
    const active=id===this.id
    if(active)this.detach()
    try {
      copyStudyFiles(row.folder,dest)
      const info=inspect(dest)
      if(info.internal!==row.internal)throw Error('学习集复制校验失败')
      this.index.prepare('UPDATE catalog SET folder=?,path_key=? WHERE id=?').run(dest,key(dest),id)
      if(active)this.select(id)
    }catch(e){
      this.index.prepare('UPDATE catalog SET folder=?,path_key=? WHERE id=?').run(row.folder,row.path_key,id)
      if(active)this.select(id)
      throw e
    }
  }
  settings(id,name) {
    name=title(name)
    const row=this.entry(id)
    if(row.deleted)throw Error('请先恢复学习集')
    const f=id===this.id?this.file:new StudyFile(row.folder)
    try {
      if(f.internal!==row.internal)throw Error('学习集文件已替换')
      f.db.prepare('UPDATE studies SET name=? WHERE id=?').run(name,f.internal)
      this.index.prepare('UPDATE catalog SET name=? WHERE id=?').run(name,id)
    } finally { if(f!==this.file)f.close() }
  }
  files(id){return listFiles(this.active(id).folder)}
  member(id,rel) {
    if(!this.files(id).some(f=>f.path===rel))throw Error('文件不存在，请刷新')
    return resolveMember(this.active(id).folder,rel)
  }
  book(id,bookId){const f=this.active(id);return f.book(f.internal,bookId)}
  async bytes(id,bookId){const f=this.active(id);return f.bytes(f.internal,bookId)}
  save(id,view,bookId,position){const f=this.active(id);f.save(f.internal,view,bookId,position)}
  cards(id){const f=this.active(id);return f.notes.list(f.internal)}
  pasteImage(id,bytes,at){return saveImage(this.active(id),bytes,at)}
  image(id,card){return readImage(this.active(id),card)}
  card(id,action){const f=this.active(id);return f.notes.command(f.internal,action)}
  updateCount(id) {
    const n=this.active(id).db.prepare('SELECT count(*) AS n FROM books WHERE attached=1').get().n
    this.index.prepare('UPDATE catalog SET count=? WHERE id=?').run(n,id)
  }
  add(id,files) {
    const f=this.active(id)
    if(!Array.isArray(files)||!files.length)throw Error('请选择 PDF')
    const paths=files.map(file=>importPDF(f.folder,file))
    f.transaction(()=>f.attach(f.internal,paths))
    this.updateCount(id)
  }
  relink(id,bookId,file) {
    const f=this.active(id)
    f.book(f.internal,bookId)
    f.replacePath(f.internal,bookId,importPDF(f.folder,file))
  }
  remove(id,bookId) {
    const f=this.active(id)
    f.remove(f.internal,bookId)
    this.updateCount(id)
  }
}
module.exports={PortableLibrary}
