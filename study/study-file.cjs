const fs = require('node:fs')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { randomUUID } = require('node:crypto')
const { StudyLibrary, initialView, initialPosition, key, title } = require('./library.cjs')
const { CardStore } = require('./card-store.cjs')
const { imagePath } = require('./image-store.cjs')
const { DB_NAME, resolveMember, importPDF, listFiles } = require('./portable-files.cjs')

const appId = 0x43465331
const { examples, guides } = require('./examples/catalog.cjs')
const required = ['PDF','图片','附件','演示图']
const check = ok => { if (!ok) throw Error('学习集格式或内容不正确，请检查文件夹') }
function guardedFile(folder) {
  const file = resolveMember(folder,DB_NAME)
  const stat = fs.statSync(file)
  check(stat.isFile() && stat.nlink===1)
  for(const suffix of ['-wal','-shm','-journal']) {
    const side = resolveMember(folder,DB_NAME+suffix,true)
    const sideStat = fs.statSync(side,{throwIfNoEntry:false})
    if(sideStat)check(sideStat.isFile() && sideStat.nlink===1)
  }
  return file
}
function checkView(view) {
  check(view && Number.isFinite(view.x) && Number.isFinite(view.y) && Number.isFinite(view.z)
    && view.z>=.09 && view.z<=3.6 && Number.isFinite(view.width) && view.width>=.1 && view.width<=.8)
}
function inspect(folder) {
  const db = new DatabaseSync(guardedFile(folder), { readOnly:true })
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
    const version=db.prepare('PRAGMA user_version').get().user_version
    check(db.prepare('PRAGMA application_id').get().application_id===appId && [1,2].includes(version))
    const tables = db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE type<>'index'").all()
    check(tables.every(t=>t.type==='table' && !/virtual table/i.test(t.sql)) &&
      tables.map(t=>t.name).sort().join(',')==='books,'+(version===2?'card_images,':'')+'cards,deleted_studies,portable,session,studies')
    check(db.prepare('PRAGMA quick_check').get().quick_check==='ok' && !db.prepare('PRAGMA foreign_key_check').get())
    const studies = db.prepare('SELECT * FROM studies').all()
    check(studies.length===1)
    const row = studies[0], id = row.id
    check(typeof id==='string' && id && row.folder==='.' && id===db.prepare('SELECT selected FROM session WHERE id=1').get()?.selected)
    title(row.name)
    checkView(JSON.parse(row.view))
    const meta = db.prepare('SELECT * FROM portable').get()
    check(meta?.version===version && (meta.tutorial===null || ['zh','en'].includes(meta.tutorial)))
    if(version===2)for(const image of db.prepare('SELECT * FROM card_images').iterate()){
      check(image.study===id && db.prepare('SELECT 1 FROM cards WHERE study=? AND id=?').get(id,image.card))
      imagePath(image)
    }
    const sources = JSON.parse(meta.sources)
    check(Array.isArray(sources) && sources.every(c=>Number.isInteger(c.id) && Number.isInteger(c.doc) &&
      Array.isArray(c.rects) && c.rects.length && c.rects.every(r=>Array.isArray(r)&&r.length===5&&r.every(Number.isFinite))))
    const books = db.prepare('SELECT * FROM books').all()
    for (const b of books) {
      check(b.study===id && path.extname(b.path).toLowerCase()==='.pdf' && key(b.path)===b.path_key)
      const file = resolveMember(folder,b.path,true)
      check(!fs.existsSync(file) || fs.statSync(file).isFile())
      const pos=JSON.parse(b.position)
      check([pos.page,pos.offset,pos.left,pos.zoom].every(Number.isFinite))
    }
    check(row.active===null || books.some(b=>b.id===row.active && b.attached))
    const count = db.prepare('SELECT count(*) AS n FROM cards').get().n
    require('./card-meta.cjs').validateMeta(db,id)
    require('./card-properties.cjs').validateProperties(db,id,books)
    if(db.prepare("SELECT 1 FROM pragma_table_info('cards') WHERE name='demo_html'").get()){
      check(!db.prepare("SELECT 1 FROM cards WHERE typeof(demo_html)<>'text' OR length(demo_html)>120000 OR instr(demo_html,char(0))>0 LIMIT 1").get())
      if(version===2)check(!db.prepare("SELECT 1 FROM cards c JOIN card_images i ON c.study=i.study AND c.id=i.card WHERE c.demo_html<>'' LIMIT 1").get())
    }
    check(db.prepare('WITH RECURSIVE tree(id) AS (SELECT id FROM cards WHERE parent IS NULL UNION SELECT c.id FROM cards c JOIN tree t ON c.parent=t.id) SELECT count(*) AS n FROM tree').get().n===count)
    return { internal:id, name:row.name, tutorial:meta.tutorial, sources, count:books.filter(b=>b.attached).length, cardCount:count }
  } finally { db.close() }
}

class StudyFile extends StudyLibrary {
  constructor(folder) {
    const info = inspect(folder)
    super(guardedFile(folder),folder,true)
    this.folder = folder
    Object.assign(this,info)
    try { this.notes = new CardStore(this) } catch (e) { this.close();throw e }
  }
  book(id,bookId) {
    const row = super.book(id,bookId)
    return {...row, relativePath:row.path, path:resolveMember(this.folder,row.path,true)}
  }
  describe(id) {
    const {name,view,active} = this.study(this.internal)
    const books = this.db.prepare('SELECT id,path,position FROM books WHERE attached=1 ORDER BY rowid').all().map(b=>{
      const file = resolveMember(this.folder,b.path,true)
      return {id:b.id,name:path.basename(file),relativePath:b.path,path:file,missing:!fs.existsSync(file),position:JSON.parse(b.position)}
    })
    return { id,name,folder:this.folder,view:JSON.parse(view),activeId:active,books,tutorial:this.tutorial,
      sources:this.sources,files:listFiles(this.folder) }
  }
}

// Build privately. Publish the database only once all referenced documents and
// the full card tree have been written. Never initialize an existing database.
function initialize(folder,{id,name,tutorial=null,existing,books=[],cards=[],include=false}) {
  const target = resolveMember(folder,DB_NAME,true)
  if (fs.existsSync(target)) throw Error('此文件夹已有学习集，请使用“打开文件夹”')
  for(const sub of required) {
    const dir=resolveMember(folder,sub,true)
    if (!fs.existsSync(dir)) fs.mkdirSync(dir)
    if (!fs.statSync(dir).isDirectory()) throw Error(sub+' 需要是文件夹')
  }
  // Legacy cards can share a tutorial ID with an unrelated lesson.
  const guide = tutorial && !existing ? examples[tutorial] : null
  const sources = guide?.cards.filter(c=>c.doc).map(({id,doc,rects})=>({id,doc,rects})) || []
  const temp = path.join(folder,'.prepare-'+randomUUID()+'.sqlite')
  const store = new StudyLibrary(temp,folder,true)
  const db=store.db
  try {
    const notes=new CardStore(store)
    db.prepare('UPDATE session SET selected=?').run(id)
    if (guide) notes.prepareTutorial(id,guide.cards)
    store.transaction(()=>{
      db.exec('PRAGMA application_id='+appId+'; CREATE TABLE portable (version INTEGER PRIMARY KEY, tutorial TEXT, sources TEXT NOT NULL) STRICT; PRAGMA defer_foreign_keys=ON')
      db.prepare('INSERT INTO portable VALUES(1,?,?)').run(tutorial,JSON.stringify(sources))
      const view = tutorial ? JSON.stringify({...initialView,fresh:true}) : existing?.view ?? JSON.stringify(initialView)
      const active = guide ? '1' : existing?.active ?? null
      if (guide) db.prepare("UPDATE studies SET name=?,folder='.',view=?,active=? WHERE id=?").run(name,view,active,id)
      else {
        db.prepare("INSERT INTO studies VALUES (?,?,'.',?,?)").run(id,name,view,active)
        const insert = db.prepare('INSERT INTO cards(study,id,title,body,color,parent,x,y,ordinal) VALUES (?,?,?,?,?,?,?,?,?)')
        for(const c of cards)insert.run(id,c.id,c.title,c.body,c.color,c.parent,c.x,c.y,c.ordinal)
      }
      const insert = db.prepare('INSERT INTO books VALUES (?,?,?,?,?,?)')
      if (guide) guide.titles.forEach((label,i)=>{
        const num=String(i+1).padStart(2,'0')
        const rel='PDF/'+num+'　'+label+'.pdf'
        const original=path.join(__dirname,'examples',tutorial+'-'+num+'.pdf')
        const dest=resolveMember(folder,rel,true)
        fs.copyFileSync(original,dest,fs.constants.COPYFILE_EXCL)
        check(fs.readFileSync(dest).equals(fs.readFileSync(original)))
        insert.run(String(i+1),id,rel,key(rel),JSON.stringify(initialPosition),1)
      })
      const seen = new Set()
      for (const b of books) {
        let rel = fs.existsSync(b.path) ? importPDF(folder,b.path) : 'PDF/缺失-'+randomUUID()+'.pdf'
        // Old libraries may have two separate references to identical PDFs.
        if (seen.has(key(rel))) {
          const copy='PDF/'+randomUUID()+'.pdf'
          fs.copyFileSync(resolveMember(folder,rel),resolveMember(folder,copy,true),fs.constants.COPYFILE_EXCL)
          rel=copy
        }
        seen.add(key(rel))
        insert.run(b.id,id,rel,key(rel),b.position,b.attached)
      }
      if(include) {
        const files=listFiles(folder).filter(f=>!f.directory && /\.pdf$/i.test(f.path)).map(f=>f.path)
        if(files.length)store.attach(id,files)
      }
    })
  } finally { store.close() }
  fs.copyFileSync(temp,target,fs.constants.COPYFILE_EXCL)
  fs.unlinkSync(temp)
  const info=inspect(folder)
  check(info.cardCount===(guide ? guide.cards.length : cards.length))
  return info
}
module.exports = { StudyFile, initialize, inspect, guides }
