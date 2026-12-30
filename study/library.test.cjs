const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const tmp = path.resolve(__dirname, '..', '.tmp')
fs.mkdirSync(tmp, { recursive: true })
const root = fs.mkdtempSync(path.join(tmp, 'study-library-'))
process.env.CARDFORGE_DATA_DIR = root
test.before(t => t.diagnostic(`Database fixtures in ${root}`))
const { StudyLibrary } = require('./library.cjs')
const sample = path.join(__dirname, 'examples', 'zh-01.pdf')
const viewA = { x: -165, y: 23, z: 1.2, width: 0.38, open: true }
const viewB = { x: 50, y: -62, z: 0.8, width: 0.46, open: false }
const posA = { page: 2, offset: 0.25, left: 0.1, zoom: 1.5 }
const posB = { page: 3, offset: 0.75, left: 0.2, zoom: 1.2 }

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(root, 'case-'))
  const db = path.join(dir, 'library.sqlite')
  const a = path.join(dir, '甲')
  const b = path.join(dir, '乙')
  const first = path.join(a, '教材.pdf')
  const second = path.join(b, '教材.pdf')
  fs.mkdirSync(a)
  fs.mkdirSync(b)
  fs.copyFileSync(sample, first)
  fs.copyFileSync(sample, second)
  let lib = new StudyLibrary(db)
  t.after(() => lib.close())
  function reopen() {
    lib.close()
    lib = new StudyLibrary(db)
    return lib
  }
  return { lib, reopen, a, b, first, second }
}

test('a name alone creates an empty folder next to the database and persists its path', t => {
  const { lib, a, reopen } = fixture(t)
  const folder = path.join(path.dirname(a), '学习集', '线性代数')
  lib.create(' 线性代数 ')
  assert.deepEqual(fs.readdirSync(folder), [])
  assert.equal(lib.state().current.folder, folder)
  lib.create('线性代数', '')
  const restored = reopen().state()
  assert.equal(restored.current.name, '线性代数')
  assert.deepEqual(restored.sets.map(s => s.folder), [folder, folder + ' (2)'])
  assert.deepEqual(fs.readdirSync(restored.current.folder), [])
})

test('automatic creation skips existing files and directories without scanning or altering them', t => {
  const dir = fs.mkdtempSync(path.join(root, 'case-'))
  const base = path.join(dir, '文档', 'CardForge', '学习集')
  const original = path.join(base, '读书')
  fs.mkdirSync(original, { recursive: true })
  const pdf = path.join(original, '教材.pdf')
  fs.copyFileSync(sample, pdf)
  fs.writeFileSync(original + ' (2)', '保留')
  const lib = new StudyLibrary(path.join(dir, 'library.sqlite'), base)
  t.after(() => lib.close())
  const scan = t.mock.method(fs, 'readdirSync')
  lib.create('读书', null, true)
  assert.equal(scan.mock.callCount(), 0)
  assert.equal(lib.state().current.folder, original + ' (3)')
  assert.deepEqual(lib.state().current.books, [])
  assert.ok(fs.readFileSync(pdf).equals(fs.readFileSync(sample)))
  assert.equal(fs.readFileSync(original + ' (2)', 'utf8'), '保留')
})

test('invalid automatic folder names leave the catalog alone and valid manual choices still work', t => {
  const { lib, a } = fixture(t)
  const before = lib.state()
  for (const name of ['.', '..', '../逃逸', '..\\逃逸', 'C:路径', '结尾.', 'A|B', 'A\0B', 'A?B', 'con.txt', 'nul', 'COM1', 'LPT².pdf'])
    assert.throws(() => lib.create(name), /文件夹名/)
  assert.deepEqual(lib.state(), before)
  assert.equal(fs.existsSync(path.join(path.dirname(a), '学习集')), false)
  lib.create('课程：问答?', a)
  assert.equal(lib.state().current.folder, a)
})

test('folder scanning is opt-in, limited to top-level PDFs, and independent of the tutorials', t => {
  const { lib, a, b, second } = fixture(t)
  const nested = path.join(b, '附录')
  fs.mkdirSync(nested)
  fs.copyFileSync(sample, path.join(nested, '练习.pdf'))
  fs.writeFileSync(path.join(b, '说明.txt'), '无')
  lib.create('自选', a)
  const empty = lib.state().selected
  assert.deepEqual(lib.state().current.books, [])
  lib.save(empty, viewB, null, null)
  lib.create('扫描', b, true)
  const scanned = lib.state().selected
  assert.deepEqual(lib.state().current.books.map(book => book.path), [second])
  for (const id of ['en', 'zh']) {
    lib.select(id)
    assert.equal(lib.state().selected, id)
    assert.equal(lib.state().current, null)
  }
  assert.deepEqual(new Set(lib.state().sets.map(set => set.id)), new Set([empty, scanned]))
  lib.select(empty)
  assert.equal(lib.state().current.activeId, null)
  assert.deepEqual(lib.state().current.view, viewB)
})

test('same names and shared paths keep separate positions and views after switching and restarting', t => {
  const { lib, a, b, first, second, reopen } = fixture(t)
  lib.create('甲班', a)
  const idA = lib.state().selected
  lib.add(idA, [first, second, first])
  const { books, activeId } = lib.state().current
  assert.equal(books.length, 2)
  const doc1 = books.find(book => book.path === first).id
  const doc2 = books.find(book => book.path === second).id
  assert.notEqual(doc1, doc2)
  assert.equal(activeId, doc1)
  lib.save(idA, viewA, doc1, posA)
  lib.add(idA, [second])
  assert.equal(lib.state().current.activeId, doc2)
  lib.save(idA, viewA, doc2, posB)
  lib.create('乙班', b)
  const idB = lib.state().selected
  lib.add(idB, [second])
  const docB = lib.state().current.activeId
  assert.notEqual(docB, doc2)
  lib.save(idB, viewB, docB, posA)

  const restored = reopen()
  assert.equal(restored.state().selected, idB)
  const setB = restored.state().current
  assert.deepEqual(setB.view, viewB)
  assert.equal(setB.activeId, docB)
  assert.deepEqual(setB.books.map(book => [book.path, book.position]), [[second, posA]])
  restored.select(idA)
  const setA = restored.state().current
  assert.deepEqual(setA.view, viewA)
  assert.equal(setA.activeId, doc2)
  assert.equal(setA.books.length, 2)
  assert.deepEqual(setA.books.find(book => book.id === doc1).position, posA)
  assert.deepEqual(setA.books.find(book => book.id === doc2).position, posB)
})

test('changing folders and detaching leave files intact, and re-adding restores the original document', async t => {
  const { lib, a, b, first, second, reopen } = fixture(t)
  lib.create('初稿', a)
  const id = lib.state().selected
  lib.add(id, [first])
  const doc = lib.state().current.activeId
  lib.save(id, viewA, doc, posA)
  lib.settings(id, '定稿', b)
  assert.deepEqual(lib.state().current.books.map(book => book.path), [first])
  lib.remove(id, doc)
  assert.equal(lib.state().current.activeId, null)
  await assert.rejects(lib.bytes(id, doc))
  const restored = reopen()
  assert.deepEqual(restored.state().current.books, [])
  assert.equal(restored.state().current.name, '定稿')
  assert.equal(restored.state().current.folder, b)
  assert.ok(fs.readFileSync(first).equals(fs.readFileSync(sample)))
  assert.ok(fs.readFileSync(second).equals(fs.readFileSync(sample)))
  restored.add(id, [first])
  assert.equal(restored.state().current.activeId, doc)
  assert.deepEqual(restored.state().current.books[0].position, posA)
})

test('a missing PDF can be relinked without a path collision or loss of identity and position', async t => {
  const { lib, a, b, first, second, reopen } = fixture(t)
  lib.create('资料', a)
  const id = lib.state().selected
  lib.add(id, [first, second])
  const doc = lib.state().current.activeId
  lib.save(id, viewA, doc, posA)
  const moved = path.join(b, '改名.pdf')
  fs.renameSync(first, moved)
  const book = db => db.state().current.books.find(item => item.id === doc)
  assert.equal(book(lib).missing, true)
  await assert.rejects(lib.bytes(id, doc))
  assert.throws(() => lib.relink(id, doc, second))
  assert.equal(book(lib).path, first)
  lib.relink(id, doc, moved)
  const restored = reopen()
  assert.equal(book(restored).missing, false)
  assert.equal(book(restored).path, moved)
  assert.deepEqual(book(restored).position, posA)
  assert.ok(Buffer.from(await restored.bytes(id, doc)).equals(fs.readFileSync(sample)))
  fs.writeFileSync(moved, 'not a PDF')
  await assert.rejects(restored.bytes(id, doc))
})

test('stale study actions, foreign document IDs and unknown IDs cannot read or change either study', async t => {
  const { lib, a, b, first, second } = fixture(t)
  const extra = path.join(b, '额外.pdf')
  fs.copyFileSync(sample, extra)
  lib.create('甲', a)
  const idA = lib.state().selected
  lib.add(idA, [first])
  const beforeA = lib.state().current
  lib.create('乙', b)
  const idB = lib.state().selected
  lib.add(idB, [second])
  const beforeB = lib.state().current
  assert.throws(() => lib.select('unknown'))
  assert.throws(() => lib.settings(idA, '改名', b))
  assert.throws(() => lib.add(idA, [extra]))
  for (const [id, doc] of [[idA, beforeA.activeId], [idB, beforeA.activeId], [idB, 'unknown']]) {
    await assert.rejects(lib.bytes(id, doc))
    assert.throws(() => lib.save(id, viewA, doc, posA))
    assert.throws(() => lib.relink(id, doc, extra))
    assert.throws(() => lib.remove(id, doc))
  }
  assert.deepEqual(lib.state().current, beforeB)
  const pending = lib.bytes(idB, beforeB.activeId)
  lib.select(idA)
  await assert.rejects(pending)
  assert.deepEqual(lib.state().current, beforeA)
})

test('deleting all sets persists an empty catalog and restores files without touching originals',t=>{
  const {lib,a,first,reopen}=fixture(t)
  lib.create('测试',a,true)
  const id=lib.selected()
  lib.archive('zh')
  lib.archive('en')
  assert.equal(lib.selected(),id)
  lib.archive(id)
  const again=reopen()
  assert.equal(again.selected(),'')
  assert.deepEqual(again.state().catalog,[])
  assert.throws(()=>again.select('zh'))
  again.create('新学习集',null)
  again.archive(id,true)
  assert.equal(again.state().current.books[0].path,first)
  assert.ok(fs.existsSync(first))
})
