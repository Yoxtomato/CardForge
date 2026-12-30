const fs = require('node:fs')
const { randomUUID } = require('node:crypto')
const { crc32 } = require('node:zlib')
const { resolveMember } = require('./portable-files.cjs')

const limit = 32 * 1024 * 1024
const signature = Buffer.from('89504e470d0a1a0a','hex')
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
function validSize(width, height) {
  return Number.isInteger(width) && Number.isInteger(height) && width>0 && height>0 &&
    width<=16384 && height<=16384 && width*height<=40000000
}
function imagePath({id,width,height}) {
  if (!uuid.test(id) || !validSize(width,height)) throw Error('图片记录无效')
  return '图片/'+id+'.png'
}

// Accept only bounded PNG bytes. Clipboard decoding happens in Electron.
function dimensions(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length>limit) throw Error('请粘贴不超过 32 MB 的图片')
  const data=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const invalid=()=>{throw Error('无法读取这张 PNG 图片')}
  if(data.length<45 || !data.subarray(0,8).equals(signature) || data.readUInt32BE(8)!==13 ||
      data.toString('ascii',12,16)!=='IHDR') invalid()
  const width=data.readUInt32BE(16), height=data.readUInt32BE(20)
  if(!validSize(width,height))throw Error('图片过大，请将单边限制在 16384 像素内，总像素限制在 4000 万内')
  let pixels=false
  for(let offset=8; offset+12<=data.length;) {
    const end=offset+8+data.readUInt32BE(offset)
    if(end+4>data.length || crc32(data.subarray(offset+4,end))!==data.readUInt32BE(end))invalid()
    const type=data.toString('ascii',offset+4,offset+8)
    if(type==='IDAT')pixels=true
    if(type==='IEND' && pixels && end===offset+8 && end+4===data.length)return {width,height}
    offset=end+4
  }
  invalid()
}

function hasImages(db) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='card_images'").get()
}

// Called in the same transaction as the very first image card. Opening a v1
// study for reading or editing text alone does not change its format.
function upgradeImages(db) {
  if(hasImages(db))return
  db.exec(`
    CREATE TABLE card_images(
      study TEXT NOT NULL, card TEXT NOT NULL, id TEXT NOT NULL UNIQUE,
      width INTEGER NOT NULL, height INTEGER NOT NULL,
      PRIMARY KEY(study,card),
      FOREIGN KEY(study,card) REFERENCES cards(study,id) ON DELETE CASCADE
    ) STRICT;
    UPDATE portable SET version=2;
    PRAGMA user_version=2;
  `)
}
// Reserve files exclusively before a synchronous SQLite transaction. Never
// remove a pre-existing file, even if two requests used the same source.
function withImages(file,write) {
  const reserved=[]
  function add(bytes) {
    const image={id:randomUUID(),...dimensions(bytes)}
    const dir=resolveMember(file.folder,'图片',true)
    if(!fs.existsSync(dir))fs.mkdirSync(dir)
    const target=resolveMember(file.folder,imagePath(image),true)
    const fd=fs.openSync(target,'wx')
    reserved.push(target)
    try {fs.writeFileSync(fd,bytes);fs.fsyncSync(fd)} finally {fs.closeSync(fd)}
    return image
  }
  try {
    return write(add)
  } catch(e) {
    // Undo/delete keep the original so redo and backups remain usable.
    for(const target of reserved)try {fs.unlinkSync(target)} catch {}
    throw e
  }
}
function saveImage(file,bytes,at) {
  if(!Number.isFinite(at?.x)||!Number.isFinite(at?.y))throw Error('图片位置无效')
  return withImages(file,add=>file.notes.command(file.internal,{
    type:'create',relation:'root',title:'',body:'',color:1,x:at.x,y:at.y
  },add(bytes)))
}
function readImage(file,card) {
  const meta=hasImages(file.db) && file.db.prepare('SELECT id,width,height FROM card_images WHERE study=? AND card=?')
    .get(file.internal,card)
  if(!meta)throw Error('找不到图片卡片')
  const target=resolveMember(file.folder,imagePath(meta))
  const stat=fs.statSync(target)
  if(!stat.isFile() || stat.size>limit || stat.nlink!==1)throw Error('图片不可用')
  const bytes=fs.readFileSync(target)
  const {width,height}=dimensions(bytes)
  if(width!==meta.width || height!==meta.height)throw Error('图片已被替换')
  return bytes
}
module.exports={saveImage,readImage,imagePath,dimensions,hasImages,upgradeImages,validSize,limit,withImages}
