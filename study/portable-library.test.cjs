const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')

const tmp = path.resolve(__dirname, '..', '.tmp')
fs.mkdirSync(tmp, { recursive: true })
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(tmp, 'study-portable-')))
process.env.CARDFORGE_DATA_DIR = root
test.before(t => t.diagnostic(`Portable library fixtures in ${root}`))
const { PortableLibrary } = require('./portable-library.cjs')
const { StudyLibrary } = require('./library.cjs')
const { CardStore } = require('./card-store.cjs')

const source = fs.readFileSync(path.join(__dirname, 'examples', 'en-01.pdf'))
const other = fs.readFileSync(path.join(__dirname, 'examples', 'en-02.pdf'))
const view = { x: -82, y: 12, z: 1.4, width: .42, open: true }
const position = { page: 1, offset: .35, left: .05, zoom: 1.2 }
const legacyFile = dir => path.join(dir, 'study-library.sqlite')
const portableFile = dir => path.join(dir, '学习集.sqlite')

function directory() {
  return fs.mkdtempSync(path.join(root, 'case-'))
}

function pdf(dir = directory(), bytes = source) {
  const file = path.join(dir, '教材.pdf')
  fs.writeFileSync(file, bytes)
  return file
}

function fixture(t) {
  const profile = directory()
  let library
  function close() {
    library?.close()
    library = null
  }
  async function open(dir = profile) {
    close()
    library = await PortableLibrary.open(legacyFile(dir), path.join(dir, '学习集'))
    return library
  }
  t.after(close)
  return { profile, open, close }
}

function create(title, relation = 'root', targetId = null) {
  return { type: 'create', relation, targetId, title, body: '正文\n第二行', color: 3, x: -25.5, y: 42 }
}

async function checkBook(lib, id, bookId, bytes) {
  const { books, folder } = lib.state().current
  const book = books.find(b => b.id === bookId)
  assert.ok(book)
  assert.equal(book.missing, false)
  assert.equal(path.isAbsolute(book.relativePath), false)
  assert.equal(book.path, path.resolve(folder, book.relativePath))
  assert.ok(book.path.startsWith(folder + path.sep))
  assert.ok(Buffer.from(await lib.bytes(id, bookId)).equals(bytes))
  return book
}

test('tutorials, default root, rename and relocation survive restart without removing the original folder', async t => {
  const { open } = fixture(t)
  let lib = await open()
  const { catalog, sets } = lib.state()
  assert.equal(sets.length, 0)
  const examples = []
  for (const entry of catalog) {
    lib.select(entry.id)
    examples.push(lib.state().current.tutorial)
    assert.equal(lib.cards(entry.id).cards.length,22)
    assert.equal(lib.state().current.books.length,3)
    const sources=lib.state().current.sources
    assert.equal(sources.length,12)
    for(const {doc,rects} of sources){
      assert.ok([1,2,3].includes(doc) && rects.length)
      for(const [page,x,y,w,h] of rects){
        assert.ok([1,2].includes(page))
        assert.ok(x>=0 && y>=0 && w>0 && h>0 && x+w<=540.01 && y+h<=860.01)
      }
    }
  }
  assert.deepEqual(examples.sort(), ['en', 'zh'])
  const custom = directory()
  lib.setDefaultRoot(custom)
  lib = await open()
  assert.equal(lib.state().defaultRoot, custom)
  lib.create('数学')
  const { id, folder, tutorial } = lib.state().current
  assert.equal(tutorial, null)
  assert.equal(folder, path.join(custom, '数学'))
  assert.ok(fs.statSync(portableFile(folder)).isFile())
  const extra = path.join('附录', '保留.txt')
  fs.mkdirSync(path.join(folder, '附录'))
  fs.writeFileSync(path.join(folder, extra), '原稿')
  lib.add(id, [pdf()])
  const book = lib.state().current.activeId
  const cards = lib.card(id, create('极限')).cards
  lib.settings(id, '高等数学')
  const parent = directory()
  lib.relocate(id, parent)
  lib = await open()
  const current = lib.state().current
  assert.equal(current.id, id)
  assert.equal(current.name, '高等数学')
  assert.equal(current.folder, path.join(parent, current.name))
  for (const dir of [folder, current.folder]) {
    assert.ok(fs.statSync(portableFile(dir)).isFile())
    assert.equal(fs.readFileSync(path.join(dir, extra), 'utf8'), '原稿')
  }
  assert.deepEqual(lib.cards(id).cards, cards)
  await checkBook(lib, id, book, source)
})

test('same-named PDFs keep their bytes and identities across detach, reattach and relink', async t => {
  const { open } = fixture(t)
  let lib = await open()
  const folder = directory()
  const local = path.join(folder, '本地.pdf')
  fs.writeFileSync(local, source)
  const firstFile = pdf()
  const external = pdf(directory(), other)
  lib.create('教材', folder, true)
  const { id, activeId: scanned } = lib.state().current
  assert.equal(lib.state().current.folder, folder)
  assert.equal((await checkBook(lib, id, scanned, source)).path, local)
  lib.add(id, [firstFile])
  const first = lib.state().current.activeId
  lib.add(id, [external])
  const second = lib.state().current.activeId
  assert.notEqual(second, first)
  assert.equal(lib.state().current.books.length, 3)
  const a = await checkBook(lib, id, first, source)
  const b = await checkBook(lib, id, second, other)
  assert.notEqual(a.path, b.path)
  lib.save(id, view, second, position)
  lib.remove(id, second)
  await assert.rejects(lib.bytes(id, second))
  assert.ok(fs.readFileSync(b.path).equals(other))
  lib = await open()
  assert.deepEqual(lib.state().current.books.map(book => book.id), [scanned, first])
  lib.add(id, [external])
  assert.equal(lib.state().current.activeId, second)
  assert.deepEqual((await checkBook(lib, id, second, other)).position, position)
  fs.renameSync(b.path, b.path + '.missing')
  assert.equal(lib.state().current.books.find(book => book.id === second).missing, true)
  await assert.rejects(lib.bytes(id, second))
  lib.relink(id, second, external)
  assert.deepEqual((await checkBook(lib, id, second, other)).position, position)
  assert.ok(fs.readFileSync(local).equals(source))
  assert.ok(fs.readFileSync(firstFile).equals(source))
  assert.ok(fs.readFileSync(external).equals(other))
})

test('one copied folder restores the tree and PDF in a fresh profile, with independent aliases for duplicate IDs', async t => {
  const { profile, open, close } = fixture(t)
  let lib = await open()
  lib.create('第一册')
  const { id, folder } = lib.state().current
  lib.add(id, [pdf(profile)])
  const book = lib.state().current.activeId
  const parent = lib.card(id, create('章节')).focusId
  lib.card(id, create('小节', 'child', parent))
  const tree = lib.card(id, {type:'move',id:parent,x:-512,y:621.75}).cards
  const saved={...view,folded:[parent],focus:parent}
  lib.save(id, saved, book, position)
  close()

  const copy = path.join(directory(), '异机副本')
  fs.cpSync(folder, copy, { recursive: true })
  fs.renameSync(profile, profile + '-offline')
  const fresh = directory()
  lib = await open(fresh)
  lib.openStudy(copy)
  assert.equal(lib.state().selected, id)
  assert.equal(lib.state().current.folder, copy)
  assert.equal(lib.state().current.activeId, book)
  assert.deepEqual(lib.state().current.view, saved)
  assert.deepEqual(lib.cards(id).cards, tree)
  assert.deepEqual((await checkBook(lib, id, book, source)).position, position)
  close()

  const duplicate = path.join(directory(), '第二份')
  fs.cpSync(copy, duplicate, { recursive: true })
  lib = await open(fresh)
  lib.openStudy(duplicate)
  const alias = lib.state().selected
  assert.notEqual(alias, id)
  assert.deepEqual(lib.cards(alias).cards, tree)
  await checkBook(lib, alias, book, source)
  const edited = lib.card(alias, create('新章节')).cards
  lib = await open(fresh)
  assert.equal(lib.state().selected, alias)
  assert.deepEqual(lib.cards(alias).cards, edited)
  lib.openStudy(copy)
  assert.equal(lib.state().selected, id)
  assert.equal(lib.state().sets.length, 2)
  assert.deepEqual(lib.cards(id).cards, tree)
})

test('stale study actions and foreign book or card IDs cannot affect another study', async t => {
  const { open } = fixture(t)
  const lib = await open()
  lib.create('甲')
  const a = lib.state().selected
  lib.add(a, [pdf()])
  const book = lib.state().current.activeId
  const tree = lib.card(a, create('甲的笔记')).cards
  lib.create('乙')
  const b = lib.state().selected
  const before = lib.state().current
  for (const id of [a, b]) {
    await assert.rejects(lib.bytes(id, book))
    assert.throws(() => lib.remove(id, book))
    assert.throws(() => lib.save(id, view, book, position))
    assert.throws(() => lib.card(id, { type: 'delete', id: tree[0].id }))
  }
  assert.deepEqual(lib.state().current, before)
  assert.deepEqual(lib.cards(b).cards, [])
  lib.select(a)
  assert.deepEqual(lib.cards(a).cards, tree)
  await checkBook(lib, a, book, source)
})

test('opening a missing, empty or corrupt study folder leaves the catalog and files alone', async t => {
  const { open } = fixture(t)
  const lib = await open()
  lib.create('保留')
  const before = lib.state()
  const empty = directory()
  const corrupt = directory()
  fs.writeFileSync(portableFile(corrupt), '非学习集')
  for (const folder of [path.join(empty, '缺失'), empty, corrupt]) {
    assert.throws(() => lib.openStudy(folder))
    assert.deepEqual(lib.state(), before)
  }
  assert.deepEqual(fs.readdirSync(empty), [])
  assert.equal(fs.readFileSync(portableFile(corrupt), 'utf8'), '非学习集')
})

test('a portable database referring to a PDF outside its folder is rejected before registration', async t => {
  const { open, close } = fixture(t)
  let lib = await open()
  lib.create('测试')
  const { id, folder } = lib.state().current
  const outside = pdf(path.dirname(folder))
  lib.add(id, [outside])
  close()
  const db = new DatabaseSync(portableFile(folder))
  try {
    assert.equal(db.prepare('UPDATE books SET path=?').run('../教材.pdf').changes, 1)
  } finally {
    db.close()
  }
  lib = await open(directory())
  const before = lib.state()
  assert.throws(() => lib.openStudy(folder))
  assert.deepEqual(lib.state(), before)
  assert.ok(fs.readFileSync(outside).equals(source))
})

test('v1 migration preserves existing cards, deleted tutorials, PDFs and the original files, and runs once', async t => {
  const { profile, open } = fixture(t)
  const file = legacyFile(profile)
  const old = new StudyLibrary(file)
  const original = pdf()
  let id, book, tree, tutorial
  try {
    const store = new CardStore(old)
    const cards = require('./examples/zh.json').cards
    store.prepareTutorial('zh', cards)
    tutorial = store.command('zh', { type: 'edit', id: String(cards[0].id), title: '我的教学笔记', body: '', color: 2 }).cards
    old.archive('en')
    old.create('旧学习集', directory())
    id = old.selected()
    old.add(id, [original])
    book = old.state().current.activeId
    old.save(id, view, book, position)
    const child = store.command(id, create('子卡')).focusId
    tree = store.command(id, create('后加的父卡', 'parent', child)).cards
  } finally {
    old.close()
  }
  const snapshot = fs.readFileSync(file)
  let lib = await open()
  assert.equal(lib.state().selected, id)
  assert.deepEqual(lib.state().current.view, view)
  assert.deepEqual(lib.cards(id).cards, tree)
  assert.deepEqual((await checkBook(lib, id, book, source)).position, position)
  assert.deepEqual(lib.state().deleted.map(s => s.id), ['en'])
  lib.select('zh')
  assert.deepEqual(lib.cards('zh').cards, tutorial)
    assert.deepEqual(lib.state().current.sources, [])
    assert.deepEqual(lib.state().current.books, [])
    assert.notEqual(lib.state().current.name, require('./examples/zh.json').name)
  lib.select(id)
  lib.settings(id, '迁移后改名')
  lib = await open()
  assert.deepEqual(lib.state().sets.map(s => s.id), [id])
  assert.equal(lib.state().current.name, '迁移后改名')
  assert.deepEqual(lib.cards(id).cards, tree)
  assert.ok(fs.readFileSync(file).equals(snapshot))
  assert.ok(fs.readFileSync(original).equals(source))
})

test('a tutorial copy carries edited cards, highlight coordinates and PDF files independently', async t => {
  const {open, close} = fixture(t)
  let lib = await open()
  const {folder,sources} = lib.state().current
  const root = lib.cards('zh').cards[0]
  const cards = lib.card('zh',{type:'edit',id:root.id,title:'独立教学副本',body:'正文',color:2}).cards
  lib.save('zh',{...view,folded:['1110'],focus:'1111'},'1',position)
  close()
  const copy = path.join(directory(),'已复制的课程')
  fs.cpSync(folder,copy,{recursive:true})
  fs.renameSync(folder,folder+'-offline')
  lib = await open(directory())
  lib.openStudy(copy)
  const {id,tutorial,books,view:restored,sources:copied} = lib.state().current
  assert.notEqual(id,'zh')
  assert.equal(tutorial,'zh')
  assert.deepEqual(copied,sources)
  assert.deepEqual(lib.cards(id).cards,cards)
  assert.deepEqual(restored.folded,['1110'])
  assert.equal(restored.focus,'1111')
  assert.equal(books.length,3)
  for (const book of books) {
    const bytes = fs.readFileSync(path.join(__dirname,'examples','zh-0'+book.id+'.pdf'))
    await checkBook(lib,id,book.id,bytes)
  }
  lib.settings('zh','另一套教学课')
  assert.equal(lib.state().selected,id)
  assert.equal(lib.state().catalog.find(r=>r.id==='zh').name,'另一套教学课')
  lib.select('zh')
  assert.notEqual(lib.cards('zh').cards[0].title,'独立教学副本')
})

test('folder-only creation, nested PDFs, archive all, reopen by folder and recovery after restart', async t => {
  const {open} = fixture(t)
  let lib = await open()
  const folder=path.join(directory(),'课程')
  const sub=path.join(folder,'单元一')
  fs.mkdirSync(sub,{recursive:true})
  pdf(sub)
  lib.create('',folder,true)
  const {id,name,books}=lib.state().current
  assert.equal(name,'课程')
  assert.equal(books[0].relativePath,'单元一/教材.pdf')
  assert.throws(()=>lib.create('重复',folder))
  assert.throws(()=>lib.relocate(id,sub))
  for(const row of lib.state().catalog)lib.archive(row.id)
  lib=await open()
  assert.equal(lib.state().current,null)
  assert.equal(lib.state().deleted.length,3)
  lib.openStudy(folder)
  assert.equal(lib.state().selected,id)
  assert.deepEqual(lib.state().current.books,books)
})
