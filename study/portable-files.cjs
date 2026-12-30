const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')

const DB_NAME = '学习集.sqlite'
const internal = new Set(['', '-journal', '-shm', '-wal'].map(suffix => DB_NAME + suffix))
const device = /^(?:con|conin\$|conout\$|prn|aux|nul|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i

function validName(name) {
  return name && !/[<>:"/\\|?*\x00-\x1f]|[ .]$/.test(name) && !device.test(name)
}

function absolute(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || /^[\\/]{2}[?.][\\/]/.test(value) ||
      value.replace(/^[A-Za-z]:[\\/]/, '').includes(':')) throw Error('请选择有效的本地路径')
  return path.resolve(value)
}

function directory(value) {
  const folder = absolute(value)
  if (!fs.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw Error('请选择可用的文件夹，不能使用链接')
  return fs.realpathSync.native(folder)
}

// Work below the canonical root. Check every component, including existing
// parents of missing files. Native realpath also catches redirected Win32 paths.
function safeEntry(file, stat) {
  return !stat.isSymbolicLink() && (stat.isDirectory() || stat.isFile()) &&
    path.relative(file, fs.realpathSync.native(file)) === ''
}

function resolveMember(root, relative, allowMissing = false) {
  const parts = typeof relative === 'string' ? relative.split('/') : []
  if (!parts.length || !parts.every(validName)) throw Error('学习集内的相对路径无效')
  let file = directory(root)
  for (const [index, part] of parts.entries()) {
    file = path.join(file, part)
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    if (!stat) {
      if (allowMissing) return path.join(file, ...parts.slice(index + 1))
      throw Error('学习集中的文件或文件夹不存在')
    }
    if (!safeEntry(file, stat)) throw Error('学习集内不能使用链接或特殊文件')
    if (index < parts.length - 1 && !stat.isDirectory()) throw Error('学习集内的路径不是文件夹')
  }
  return file
}

function scan(root, copying) {
  const result = []
  function visit(folder, prefix) {
    const entries = fs.readdirSync(folder, { withFileTypes: true })
    entries.sort((a, b) => b.isDirectory() - a.isDirectory() || a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
    for (const entry of entries) {
      const relative = prefix + entry.name
      if (!copying && (internal.has(relative.toLowerCase()) || entry.name.toLowerCase() === '.tmp')) continue
      const file = path.join(folder, entry.name)
      if (!validName(entry.name) || !safeEntry(file, entry)) {
        if (copying) throw Error('无法复制链接、特殊文件或不支持的文件名：' + relative)
        continue
      }
      result.push({ path: relative, directory: entry.isDirectory() })
      if (entry.isDirectory()) visit(file, relative + '/')
    }
  }
  visit(root, '')
  return result
}

function listFiles(root) {
  return scan(directory(root), false)
}

function digest(file) {
  const hash = createHash('sha256')
  const buffer = Buffer.allocUnsafe(128 * 1024)
  const fd = fs.openSync(file, 'r')
  try {
    let n
    while ((n = fs.readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, n))
    return hash.digest('hex')
  } finally {
    fs.closeSync(fd)
  }
}

function identical(source, target) {
  return fs.statSync(source).size === fs.statSync(target).size && digest(source) === digest(target)
}

function copyVerified(source, target) {
  fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL)
  if (!identical(source, target)) throw Error('复制后的文件校验失败：' + path.basename(target))
}

function contains(root, file) {
  const rel = path.relative(root, file)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}

function importPDF(root, absoluteFile) {
  const folder = directory(root)
  const source = absolute(absoluteFile)
  const { base, name, ext } = path.parse(source)
  if (ext.toLowerCase() !== '.pdf' || !validName(base) ||
      !fs.lstatSync(source, { throwIfNoEntry: false })?.isFile()) throw Error('请选择存在的 PDF 文件')

  // A junction inside a study must never turn into an external import.
  const original = path.resolve(root)
  const real = fs.realpathSync.native(source)
  const relative = contains(original, source) ? path.relative(original, source) :
    contains(folder, real) ? path.relative(folder, real) : null
  if (relative !== null) {
    const member = relative.split(path.sep).join('/')
    resolveMember(folder, member)
    return member
  }

  const pdf = resolveMember(folder, 'PDF', true)
  if (!fs.existsSync(pdf)) fs.mkdirSync(pdf)
  for (let n = 1; ; n++) {
    const member = 'PDF/' + (n === 1 ? base : name + ' (' + n + ')' + ext)
    const target = resolveMember(folder, member, true)
    const stat = fs.lstatSync(target, { throwIfNoEntry: false })
    if (!stat) {
      copyVerified(source, target)
      return member
    }
    if (stat.isFile() && identical(source, target)) return member
  }
}

// The caller closes the database first. Include hidden files and empty folders.
// Preflight the entire source before creating anything. Never remove the source.
function copyStudyFiles(root, dest) {
  const source = directory(root)
  const target = directory(dest)
  if (contains(source, target) || contains(target, source)) throw Error('学习集文件夹不能相同或相互包含')
  if (fs.readdirSync(target).length) throw Error('请选择空文件夹')
  for (const entry of scan(source, true)) {
    const from = resolveMember(source, entry.path)
    const to = resolveMember(target, entry.path, true)
    if (entry.directory) fs.mkdirSync(to)
    else copyVerified(from, to)
  }
}

module.exports = { DB_NAME, listFiles, resolveMember, importPDF, copyStudyFiles, validName }
