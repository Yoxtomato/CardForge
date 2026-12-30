const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { DB_NAME, listFiles, resolveMember, importPDF, copyStudyFiles } = require('./portable-files.cjs')

const tmp = path.resolve(__dirname, '..', '.tmp')
fs.mkdirSync(tmp, { recursive: true })
const fixtures = fs.mkdtempSync(path.join(tmp, 'study-portable-files-'))
process.env.CARDFORGE_DATA_DIR = fixtures
test.before(t => t.diagnostic('Isolated study directories in ' + fixtures))

function folder(parent, name) {
  const dir = path.join(parent, name)
  fs.mkdirSync(dir)
  return dir
}

function write(parent, name, data = name) {
  const file = path.join(parent, name)
  fs.writeFileSync(file, data, { flag: 'wx' })
  return file
}

function fixture() {
  const base = fs.mkdtempSync(path.join(fixtures, 'case-'))
  return { root: folder(base, '学习集'), external: folder(base, '学习集2'), dest: folder(base, '副本') }
}

test('tree includes empty folders and arbitrary files, in directory-first natural order', () => {
  const { root } = fixture()
  const a = folder(root, 'A')
  write(root, '10.pdf')
  write(root, '2.pdf')
  write(root, 'README.txt')
  write(a, '封面.png')
  folder(a, 'B')
  folder(root, 'PDF')
  write(folder(root, '.tmp'), 'test.pdf')
  write(folder(a, '.tmp'), 'x')
  for (const suffix of ['', '-journal', '-wal', '-shm']) write(root, DB_NAME + suffix)
  assert.deepEqual(listFiles(root), [
    { path: 'A', directory: true }, { path: 'A/B', directory: true },
    { path: 'A/封面.png', directory: false }, { path: 'PDF', directory: true },
    { path: '2.pdf', directory: false }, { path: '10.pdf', directory: false },
    { path: 'README.txt', directory: false }
  ])
})

test('members use slash-separated Windows-safe names and require real parents unless missing is allowed', () => {
  const { root, external } = fixture()
  const a = folder(root, '课本')
  const pdf = write(a, '第一册.pdf')
  assert.equal(resolveMember(root, '课本'), a)
  assert.equal(resolveMember(root, '课本/第一册.pdf'), pdf)
  assert.throws(() => resolveMember(root, '课本/缺少.pdf'), /不存在/)
  assert.throws(() => resolveMember(root, '课本/第一册.pdf/a', true), /文件夹/)
  assert.equal(resolveMember(root, '课本/x/y', true), path.join(a, 'x', 'y'))
  for (const member of [null, 0, '', '.', '..', '../a', 'a/../b', 'a/./b', 'a//b', 'a/', '/a', '\\a', 'a\\b',
    'a/..\\b', 'C:one', 'D:/x', '//server/share', '\\\\?\\C:\\file', '\\\\.\\NUL', external,
    'file:ads.pdf', 'null\0.pdf', 'a./b', 'a /b', 'pdf/PRN', 'con .txt', 'AUX.pdf', 'COM².pdf', 'LPT1', 'nul']) {
    assert.throws(() => resolveMember(root, member, true), /相对路径/, String(member))
  }
})

test('external PDF copies preserve originals, reuse identical bytes and disambiguate name collisions', t => {
  const { root, external } = fixture()
  const first = Buffer.alloc(300_000, 1)
  const second = Buffer.from(first)
  second[second.length - 1] = 2
  const file1 = write(external, '讲义.PDF', first)
  const file2 = write(folder(external, '另一门'), '讲义.PDF', second)
  const copy = t.mock.method(fs, 'copyFileSync')
  assert.equal(importPDF(root, file1), 'PDF/讲义.PDF')
  assert.equal(importPDF(root, file1), 'PDF/讲义.PDF')
  assert.equal(importPDF(root, file2), 'PDF/讲义 (2).PDF')
  assert.equal(importPDF(root, file2), 'PDF/讲义 (2).PDF')
  assert.deepEqual(copy.mock.calls.map(call => call.arguments[2]), [fs.constants.COPYFILE_EXCL, fs.constants.COPYFILE_EXCL])
  assert.ok(fs.readFileSync(file1).equals(first) && fs.readFileSync(file2).equals(second))
  assert.ok(fs.readFileSync(resolveMember(root, 'PDF/讲义.PDF')).equals(first))
  assert.ok(fs.readFileSync(resolveMember(root, 'PDF/讲义 (2).PDF')).equals(second))
})

test('in-place imports retain subfolders and reject invalid inputs without creating a PDF directory', () => {
  const { root, external } = fixture()
  const file = write(folder(root, '自选目录'), '书.pdf')
  assert.equal(importPDF(root, file), '自选目录/书.pdf')
  for (const invalid of ['relative.pdf', write(external, '书.txt'), folder(root, '目录.pdf'), path.join(root, '不存在.pdf')])
    assert.throws(() => importPDF(root, invalid))
  assert.ok(!fs.existsSync(path.join(root, 'PDF')))
})

test('a directory redirected by a reparse point is blocked even when reported as a normal directory', t => {
  const { root, external, dest } = fixture()
  const redirected = folder(root, 'PDF')
  const realpath = fs.realpathSync.native
  t.mock.method(fs.realpathSync, 'native', file => file === redirected ? external : realpath(file))
  assert.deepEqual(listFiles(root), [])
  assert.throws(() => resolveMember(root, 'PDF/不存在.pdf', true), /链接/)
  assert.throws(() => copyStudyFiles(root, dest), /链接/)
  assert.deepEqual(fs.readdirSync(dest), [])
})

test('junctions are omitted from the tree, refused even as intermediate components and block relocation', t => {
  const { root, external, dest } = fixture()
  const book = write(external, '外部.pdf')
  const link = path.join(root, 'PDF')
  try {
    fs.symlinkSync(external, link, 'junction')
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('Creating a real junction requires permission outside this sandbox')
    throw error
  }
  write(root, DB_NAME)
  assert.deepEqual(listFiles(root), [])
  for (const member of ['PDF', 'PDF/外部.pdf', 'PDF/缺少/目录'])
    assert.throws(() => resolveMember(root, member, true), /链接/)
  assert.throws(() => importPDF(root, path.join(link, '外部.pdf')), /链接/)
  assert.throws(() => importPDF(root, book), /链接/)
  assert.throws(() => copyStudyFiles(root, dest), /链接/)
  assert.throws(() => copyStudyFiles(link, dest), /链接/)
  assert.deepEqual(fs.readdirSync(dest), [])
  assert.deepEqual(fs.readdirSync(external), ['外部.pdf'])
})

test('relocation includes the database, hidden files and empty directories and keeps original bytes', () => {
  const { root, dest } = fixture()
  const files = [
    write(root, DB_NAME, Buffer.from([1, 2, 3])),
    write(folder(root, '.tmp'), '临时记录'),
    write(folder(folder(root, '课程'), '讲义'), '书.pdf', Buffer.alloc(0)),
    write(root, '笔记.md')
  ]
  folder(root, '空目录')
  const originals = files.map(file => fs.readFileSync(file))
  copyStudyFiles(root, dest)
  assert.deepEqual(listFiles(dest), listFiles(root))
  for (const [index, file] of files.entries()) {
    assert.deepEqual(fs.readFileSync(file), originals[index])
    assert.deepEqual(fs.readFileSync(path.join(dest, path.relative(root, file))), originals[index])
  }
  assert.throws(() => copyStudyFiles(root, dest), /空文件夹/)
  assert.throws(() => copyStudyFiles(root, root), /包含/)
  assert.throws(() => copyStudyFiles(root, path.join(root, '空目录')), /包含/)
  assert.throws(() => copyStudyFiles(root, path.dirname(root)), /包含/)
})

test('a same-length corrupted copy fails verification and leaves the original intact', t => {
  const { root, dest } = fixture()
  const db = write(root, DB_NAME, '1234')
  t.mock.method(fs, 'copyFileSync', (source, target, flags) => {
    assert.equal(flags, fs.constants.COPYFILE_EXCL)
    fs.writeFileSync(target, '1235', { flag: 'wx' })
  })
  assert.throws(() => copyStudyFiles(root, dest), /校验失败/)
  assert.equal(fs.readFileSync(db, 'utf8'), '1234')
})
