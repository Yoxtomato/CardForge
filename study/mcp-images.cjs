const fs=require('node:fs')
const path=require('node:path')
const {validName,resolveMember}=require('./portable-files.cjs')
const {limit,dimensions,validSize,withImages}=require('./image-store.cjs')

// Pure validation only. In particular, do not probe paths, drives, or file
// metadata until the exact list of source paths has been confirmed.
function imageRequest(op){
  const {key,title='',imagePng,imageFile}=op
  if('imagePng' in op && 'imageFile' in op)throw Error('imageFile 和 imagePng 只能选择一个')
  if('imageFile' in op){
    if(typeof imageFile==='string'&&imageFile.length<=4096&&/^[a-z]:[\\/]/i.test(imageFile)&&
       !/[\u202a-\u202e\u2066-\u2069\u200b-\u200f]/u.test(imageFile)&&
       imageFile.slice(3).split(/[\\/]/).every(validName)&&/\.(png|jpe?g)$/i.test(imageFile))
      return {key,title,file:imageFile}
    throw Error('请使用本机 PNG 或 JPEG 的完整绝对路径，不支持网络、设备或相对路径')
  }
  if(typeof imagePng==='string'&&imagePng.length<=360000){
    const encoded=imagePng.replace(/^data:image\/png;base64,/i,'')
    const bytes=Buffer.from(encoded,'base64')
    if(bytes.toString('base64')===encoded){
      dimensions(bytes)
      return {key,bytes}
    }
  }
  throw Error('imagePng 需要有效 PNG Base64，最多 360000 字符')
}

// Bound a JPEG before asking Chromium to allocate the decoded bitmap.
function jpegSize(bytes){
  if(bytes[0]!==255||bytes[1]!==216)return false
  let i=2
  while(bytes[i++]===255){
    while(bytes[i]===255)i++
    const marker=bytes[i++]
    if(i+2>bytes.length||marker===218||marker===217)return false
    const length=bytes.readUInt16BE(i)
    if(length<2||i+length>bytes.length)return false
    if([192,193,194].includes(marker))return length>=8&&validSize(bytes.readUInt16BE(i+5),bytes.readUInt16BE(i+3))
    i+=length
  }
  return false
}

function fromDisk(file){
  const root=file.slice(0,2)+'\\'
  if(path.relative(root,fs.realpathSync.native(root)))throw Error()
  const source=resolveMember(root,file.slice(3).replaceAll('\\','/'))
  const fd=fs.openSync(source,'r')
  try{
    const stat=fs.fstatSync(fd)
    if(!stat.isFile()||stat.nlink!==1||stat.size<=0||stat.size>limit)throw Error()
    const bytes=Buffer.alloc(stat.size)
    if(fs.readSync(fd,bytes)!==stat.size)throw Error()
    if(/\.png$/i.test(file))dimensions(bytes)
    else if(!jpegSize(bytes))throw Error()
    return bytes
  }finally{fs.closeSync(fd)}
}

function png(request){
  try{
    const bytes=request.bytes??fromDisk(request.file)
    // Node-only unit tests can use verified PNGs. The desktop app always
    // decodes and re-encodes both sources, discarding non-pixel payloads.
    if(!process.versions.electron){dimensions(bytes);return bytes}
    const image=require('electron').nativeImage.createFromBuffer(bytes)
    const {width,height}=image.getSize()
    if(image.isEmpty()||!validSize(width,height))throw Error()
    return image.toPNG()
  }catch{throw Error('无法导入图片，请检查文件存在、格式、尺寸和大小，原文件不能超过 32 MB')}
}

function writeImages(file,requests,commit){
  return withImages(file,add=>{
    const images=new Map()
    let total=0
    for(const request of requests){
      const bytes=png(request)
      total+=bytes.length
      if(total>limit)throw Error('图片转为 PNG 后每批合计不能超过 32 MB')
      try{images.set(request.key,add(bytes))}
      catch{throw Error('无法保存图片，请检查学习集图片目录或磁盘空间')}
    }
    return commit(images)
  })
}

module.exports={imageRequest,writeImages}
