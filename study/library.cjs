const { DatabaseSync } = require('node:sqlite')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const initialView = { x: 0, y: 0, z: 1, width: .38, open: true }
const initialPosition = { page: 1, offset: 0, left: 0, zoom: 1 }
const key = file => process.platform === 'win32' ? file.toLowerCase() : file
function title(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 80) throw Error('请输入 1 至 80 个字符的名称')
  return value.trim()
}
function directory(folder) {
  if (!path.isAbsolute(folder) || !fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw Error('请选择可用的文件夹')
  return path.resolve(folder)
}
function createFolder(root, name) {
  const device = /^(?:con|conin\$|conout\$|prn|aux|nul|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i
  if (/[<>:"/\\|?*\x00-\x1f]/.test(name) || name.endsWith('.') || device.test(name))
    throw Error('名称不能用作 Windows 文件夹名，请修改名称或选择已有文件夹')
  try {
    fs.mkdirSync(root, { recursive: true })
    for (let i = 1; ; i++) {
      const folder = path.join(root, i === 1 ? name : name + ' (' + i + ')')
      try {
        // Reserve a new directory atomically, even if two windows use the same name.
        fs.mkdirSync(folder)
        return folder
      } catch (e) {
        if (e.code !== 'EEXIST') throw e
      }
    }
  } catch (cause) {
    throw Error('无法自动创建文件夹，请检查目录权限或选择已有文件夹', { cause })
  }
}
function pdfPath(file) {
  if (!path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.pdf' ||
      !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw Error('请选择存在的 PDF 文件')
  return path.resolve(file)
}
function number(value, min, max) {
  if (!Number.isFinite(value) || value < min || value > max) throw Error('阅读位置或画布参数不正确')
  return value
}

// The catalog belongs to this Windows user. The selected folders and source files stay read-only.
class StudyLibrary {
  constructor(dbFile, defaultFolderRoot = path.join(path.dirname(dbFile), '学习集'), portable = false) {
    this.defaultFolderRoot = path.resolve(defaultFolderRoot)
    this.db = new DatabaseSync(dbFile)
    this.db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=2000')
    const version = this.db.prepare('PRAGMA user_version').get().user_version
    if (version > (portable ? 2 : 1)) {
      this.close()
      throw Error('请使用较新版本打开此学习库')
    }
    this.db.exec(portable ? 'PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL' : 'PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL')
    if (!version) this.transaction(() => this.db.exec(`
      CREATE TABLE studies (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, folder TEXT NOT NULL,
        view TEXT NOT NULL, active TEXT
      );
      CREATE TABLE books (
        id TEXT PRIMARY KEY, study TEXT NOT NULL REFERENCES studies(id),
        path TEXT NOT NULL, path_key TEXT NOT NULL, position TEXT NOT NULL,
        attached INTEGER NOT NULL CHECK(attached IN (0,1)),
        UNIQUE(study, path_key)
      );
      CREATE TABLE session (id INTEGER PRIMARY KEY CHECK(id=1), selected TEXT NOT NULL);
      INSERT INTO session VALUES (1,'zh');
      PRAGMA user_version=1;
    `))
    this.db.exec('CREATE TABLE IF NOT EXISTS deleted_studies(id TEXT PRIMARY KEY)')
  }
  close() { this.db.close() }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  selected() { return this.db.prepare('SELECT selected FROM session WHERE id=1').get().selected }
  study(id) {
    const row = this.db.prepare('SELECT * FROM studies WHERE id=?').get(id)
    if (!row || id !== this.selected()) throw Error('学习集已切换，请重新选择')
    return row
  }
  book(id, bookId) {
    const row = this.db.prepare('SELECT * FROM books WHERE study=? AND id=? AND attached=1').get(id, bookId)
    if (!row) throw Error('文件已移除，请刷新文档列表')
    return row
  }
  state() {
    const selected = this.selected()
    const sets = this.db.prepare(`SELECT id,name,folder,
      (SELECT count(*) FROM books WHERE study=studies.id AND attached=1) AS count
      FROM studies WHERE id NOT IN ('zh','en') ORDER BY rowid`).all().map(row => ({ ...row }))
    const hidden=new Set(this.db.prepare('SELECT id FROM deleted_studies').all().map(r=>r.id))
    const { examples }=require('./examples/catalog.cjs')
    const all=sets.concat(Object.entries(examples).map(([id,guide])=>({
      id,name:guide.name,folder:'',count:guide.titles.length
    })))
    let current = null
    if (selected && selected !== 'zh' && selected !== 'en') {
      const { id, name, folder, view, active } = this.study(selected)
      const books = this.db.prepare('SELECT id,path,position FROM books WHERE study=? AND attached=1 ORDER BY rowid')
        .all(id).map(row => ({
          id: row.id, path: row.path, name: path.basename(row.path),
          position: JSON.parse(row.position), missing: !fs.existsSync(row.path)
        }))
      current = { id, name, folder, view: JSON.parse(view), activeId: active, books }
    }
    return { selected, sets:sets.filter(s=>!hidden.has(s.id)), current,
      catalog:all.filter(s=>!hidden.has(s.id)), deleted:all.filter(s=>hidden.has(s.id)) }
  }
  archive(id, restore=false) {
    this.transaction(()=>{
      const {catalog,deleted,selected}=this.state()
      if(!(restore?deleted:catalog).some(s=>s.id===id))throw Error('学习集状态已变化')
      if(restore)this.db.prepare('DELETE FROM deleted_studies WHERE id=?').run(id)
      else this.db.prepare('INSERT INTO deleted_studies VALUES (?)').run(id)
      if(restore||id===selected)this.db.prepare('UPDATE session SET selected=?')
        .run(restore?id:catalog.find(s=>s.id!==id)?.id||'')
    })
  }
  select(id) {
    this.transaction(() => {
      if(this.db.prepare('SELECT 1 FROM deleted_studies WHERE id=?').get(id))throw Error('学习集已删除')
      if (id !== 'zh' && id !== 'en' && !this.db.prepare('SELECT id FROM studies WHERE id=?').get(id)) throw Error('找不到学习集')
      this.db.prepare('UPDATE session SET selected=?').run(id)
    })
  }
  create(name, folder, includePdfs = false) {
    name = title(name)
    const automatic = folder == null || folder === ''
    if (!automatic) folder = directory(folder)
    const id = randomUUID()
    const files = !automatic && includePdfs ? fs.readdirSync(folder, { withFileTypes: true })
      .filter(f => f.isFile() && path.extname(f.name).toLowerCase() === '.pdf')
      .map(f => path.join(folder, f.name)).sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true })) : []
    this.transaction(() => {
      if (automatic) folder = createFolder(this.defaultFolderRoot, name)
      this.db.prepare('INSERT INTO studies VALUES (?,?,?,?,NULL)').run(id, name, folder, JSON.stringify(initialView))
      this.db.prepare('UPDATE session SET selected=?').run(id)
      if (files.length) this.attach(id, files)
    })
  }
  settings(id, name, folder) {
    const study = this.study(id)
    const next = study.folder === folder ? folder : directory(folder)
    this.transaction(() => this.db.prepare('UPDATE studies SET name=?,folder=? WHERE id=?').run(title(name), next, id))
  }
  // Keep detached rows so later annotations and page references retain their identities.
  attach(id, files) {
    const insert = this.db.prepare(`INSERT INTO books VALUES (?,?,?,?,?,1)
      ON CONFLICT(study,path_key) DO UPDATE SET attached=1,path=excluded.path RETURNING id`)
    let first
    for (const file of files) {
      const row = insert.get(randomUUID(), id, file, key(file), JSON.stringify(initialPosition))
      if (!first) first = row.id
    }
    this.db.prepare("UPDATE studies SET active=?,view=json_set(view,'$.open',json('true')) WHERE id=?").run(first, id)
  }
  add(id, paths) {
    this.study(id)
    if (!Array.isArray(paths) || !paths.length) throw Error('请选择 PDF')
    const files = paths.map(pdfPath)
    this.transaction(() => this.attach(id, files))
  }
  remove(id, bookId) {
    const study = this.study(id)
    this.book(id, bookId)
    this.transaction(() => {
      this.db.prepare('UPDATE books SET attached=0 WHERE id=? AND study=?').run(bookId, id)
      if (study.active === bookId) this.db.prepare(`UPDATE studies SET active=(
        SELECT id FROM books WHERE study=? AND attached=1 ORDER BY rowid LIMIT 1
      ) WHERE id=?`).run(id, id)
    })
  }
  relink(id, bookId, filePath) {
    this.study(id)
    this.book(id, bookId)
    const file = pdfPath(filePath)
    this.replacePath(id, bookId, file)
  }
  replacePath(id, bookId, file) {
    this.transaction(() => {
      if (this.db.prepare('SELECT id FROM books WHERE study=? AND path_key=? AND id<>?').get(id, key(file), bookId))
        throw Error('这个路径已关联过另一份文档，请选择对应的原文件')
      this.db.prepare('UPDATE books SET path=?,path_key=? WHERE study=? AND id=?').run(file, key(file), id, bookId)
    })
  }
  save(id, view, bookId, position) {
    const study = this.study(id)
    if (bookId) this.book(id, bookId)
    else if (study.active !== null || bookId !== null) throw Error('请先选择文档')
    const normalized = {
      x: number(view.x, -1e9, 1e9), y: number(view.y, -1e9, 1e9), z: number(view.z, .09, 3.6),
      width: number(view.width, .1, .8), open: !!view.open,
      ...(typeof view.focus === 'string' ? {focus:view.focus} : {}),
      ...(Array.isArray(view.folded) ? {folded:view.folded.filter(id=>typeof id==='string')} : {})
    }
    const pos = bookId && position && {
      page: Math.floor(number(position.page, 1, 1e7)), offset: number(position.offset, 0, 1),
      left: number(position.left, 0, 1), zoom: number(position.zoom, .65, 2.4)
    }
    this.transaction(() => {
      if (pos) this.db.prepare('UPDATE books SET position=? WHERE study=? AND id=?').run(JSON.stringify(pos), id, bookId)
      this.db.prepare('UPDATE studies SET view=?,active=? WHERE id=?').run(JSON.stringify(normalized), bookId, id)
    })
  }
  async bytes(id, bookId) {
    this.study(id)
    const file = this.book(id, bookId).path
    const handle = await fs.promises.open(file, 'r')
    try {
      const stat = await handle.stat()
      if (!stat.isFile() || stat.size > 256 * 1024 * 1024) throw Error('此版本暂支持 256 MB 以内的 PDF')
      const head = Buffer.alloc(1024)
      await handle.read(head, 0, head.length, 0)
      if (!head.includes('%PDF-')) throw Error('没有找到有效的 PDF 文件头')
      const bytes = await handle.readFile()
      this.study(id)
      if (this.book(id, bookId).path !== file) throw Error('文件已重新关联')
      return bytes
    } finally { await handle.close() }
  }
}
module.exports = { StudyLibrary, title, directory, createFolder, initialView, initialPosition, key }
