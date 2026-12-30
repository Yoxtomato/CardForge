// These optional columns are independent of the image storage version.
// A missing or NULL width means the renderer measures the content.
function hasWidth(db){
  return !!db.prepare("SELECT 1 FROM pragma_table_info('cards') WHERE name='manual_width'").get()
}
function hasSource(db){
  return !!db.prepare("SELECT 1 FROM pragma_table_info('cards') WHERE name='source_json'").get()
}
function checkedWidth(width){
  if(width!==null&&(!Number.isInteger(width)||width<140||width>1200))
    throw Error('卡片宽度应为 140 至 1200 的整数，或恢复自动宽度')
  return width
}
function checkedSource(value){
  const {doc,text,rects}=value??{}
  if(typeof doc!=='string'||!doc||doc.includes('\0')||doc.length>160||
      typeof text!=='string'||!text.trim()||text.length>120000||text.includes('\0')||
      !Array.isArray(rects)||!rects.length||rects.length>4096||
      Object.keys(value).some(key=>!['doc','text','rects'].includes(key)))
    throw Error('PDF 摘录来源无效，原文最多 120000 字符，标记最多 4096 处')
  // PDF user-space coordinates can be negative on pages with an offset CropBox.
  // Copy every tuple so later changes to a caller's input cannot affect redo.
  const copy=[]
  for(const rect of rects){
    if(!Array.isArray(rect)||rect.length!==5)throw Error('PDF 摘录坐标无效')
    const [page,x,y,w,h]=rect
    if(!Number.isSafeInteger(page)||page<1||![x,y,w,h,x+w,y+h].every(Number.isFinite)||w<=0||h<=0)
      throw Error('PDF 摘录坐标无效')
    copy.push([page,x,y,w,h])
  }
  return {doc,rects:copy,text}
}
function validateProperties(db,study,books){
  if(hasWidth(db)){
    for(const row of db.prepare('SELECT manual_width FROM cards WHERE study=? AND manual_width IS NOT NULL').iterate(study))
      checkedWidth(row.manual_width)
  }
  if(hasSource(db)){
    // Detaching a document preserves its ID. Existing excerpts remain valid and
    // will work again when the same document is reattached.
    const known=new Set(books.map(b=>b.id))
    for(const row of db.prepare('SELECT source_json FROM cards WHERE study=? AND source_json IS NOT NULL').iterate(study)){
      const source=checkedSource(JSON.parse(row.source_json))
      if(!known.has(source.doc))throw Error('找不到摘录对应的学习集文档')
    }
  }
}
// Always called in the same transaction as the card mutation and history step.
function writeProperties(db,study,id,{width,source}){
  if(width!==undefined){
    if(!hasWidth(db))db.exec('ALTER TABLE cards ADD COLUMN manual_width INTEGER CHECK(manual_width BETWEEN 140 AND 1200)')
    db.prepare('UPDATE cards SET manual_width=? WHERE study=? AND id=?').run(width,study,id)
  }
  if(source!==undefined){
    if(!hasSource(db))db.exec('ALTER TABLE cards ADD COLUMN source_json TEXT')
    db.prepare('UPDATE cards SET source_json=? WHERE study=? AND id=?').run(JSON.stringify(source),study,id)
  }
}
module.exports={hasWidth,hasSource,checkedWidth,checkedSource,validateProperties,writeProperties}
