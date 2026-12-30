function check(ok,reason='卡片标签或连接数据无效'){
  if(!ok)throw Error(reason)
}
function normalizeTags(tags){
  check(Array.isArray(tags)&&tags.length<=20,'每张卡片最多 20 个标签')
  const result=new Set()
  for(const value of tags){
    check(typeof value==='string')
    const tag=value.trim().replace(/^[#\s]+/u,'')
    check(tag&&[...tag].length<=32&&!/[，,\x00-\x1f\x7f]/u.test(tag),'标签限 1 至 32 个字符，不能含逗号或控制字符')
    result.add(tag)
  }
  return [...result]
}
function linkValue({targetId,label='',bidirectional=false}){
  check(typeof targetId==='string'&&targetId&&typeof bidirectional==='boolean')
  check(typeof label==='string'&&[...label].length<=80&&!/[\x00-\x1f\x7f]/u.test(label),'连线标注限 80 个字符，不能含控制字符')
  return {targetId,label:label.trim(),bidirectional}
}
function hasMeta(db){
  return !!db.prepare("SELECT 1 FROM pragma_table_info('cards') WHERE name='tags_json'").get()
}
function readMeta(db,study,rows){
  if(!hasMeta(db))return
  const cards=new Map(rows.map(c=>[c.id,c]))
  for(const r of db.prepare("SELECT id,tags_json,links_json FROM cards WHERE study=? AND (tags_json<>'[]' OR links_json<>'[]')").iterate(study)){
    const card=cards.get(r.id)
    if(!card)continue
    if(r.tags_json!=='[]')card.tags=JSON.parse(r.tags_json)
    if(r.links_json!=='[]')card.links=JSON.parse(r.links_json)
  }
}
function validateMeta(db,study){
  if(!hasMeta(db))return
  const cards=db.prepare('SELECT id FROM cards WHERE study=?').all(study)
  readMeta(db,study,cards)
  const ids=new Set(cards.map(c=>c.id)),pairs=new Set()
  for(const c of cards){
    if(c.tags!==undefined)check(JSON.stringify(normalizeTags(c.tags))===JSON.stringify(c.tags))
    if(c.links===undefined)continue
    check(Array.isArray(c.links))
    for(const edge of c.links){
      const value=linkValue(edge)
      check(JSON.stringify(value)===JSON.stringify(edge)&&edge.targetId!==c.id&&ids.has(edge.targetId))
      const key=JSON.stringify([c.id,edge.targetId].sort())
      check(!pairs.has(key))
      pairs.add(key)
    }
  }
}
function writeMeta(db,study,id,{tags,links}){
  if(tags===undefined&&links===undefined)return
  if(!hasMeta(db))db.exec("ALTER TABLE cards ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'; ALTER TABLE cards ADD COLUMN links_json TEXT NOT NULL DEFAULT '[]'")
  db.prepare('UPDATE cards SET tags_json=coalesce(?,tags_json),links_json=coalesce(?,links_json) WHERE study=? AND id=?')
    .run(tags?JSON.stringify(tags):null,links?JSON.stringify(links):null,study,id)
}
function changedEdges(id,before,after){
  return {type:'edit',id,focus:id,undoFocus:id,before:{links:before},after:{links:after}}
}
function planLinks(cards,branchId,ops,whole){
  check(branchId!==null||whole,'跨分支连接需整图授权')
  const scope=new Map(),changed=new Map()
  for(const card of cards)if(branchId===null||card.id===branchId||scope.has(card.parent))scope.set(card.id,card)
  for(const op of ops){
    const {type,id,targetId}=op
    const allowed=type==='link'?['type','id','targetId','label','bidirectional']:['type','id','targetId']
    check(['link','unlink'].includes(type)&&Object.keys(op).every(k=>allowed.includes(k)),'请单独提交连接操作')
    check(scope.has(id)&&scope.has(targetId),'连接两端必须在指定范围内')
    check(id!==targetId,'不能连接到自己')
    const src=scope.get(id),dst=scope.get(targetId)
    check(!dst.links?.some(e=>e.targetId===id),'已存在反向连接，请修改原连接')
    if(!changed.has(id))changed.set(id,src.links||[])
    const links=src.links=[...src.links||[]]
    const i=links.findIndex(e=>e.targetId===targetId)
    if(type==='unlink'){
      check(i>=0,'连接不存在')
      links.splice(i,1)
    }else{
      const value=linkValue(op)
      check(JSON.stringify(links[i])!==JSON.stringify(value),'连接没有变化')
      links[i<0?links.length:i]=value
    }
  }
  return Array.from(changed,([id,before])=>changedEdges(id,before,scope.get(id).links))
}
// Called after a whole deletion batch, including deletes spanning several
// branches. Edges owned by deleted cards are already in the undo rows.
function danglingEdges(cards){
  const ids=new Set(cards.map(c=>c.id)),steps=[]
  for(const {id,links} of cards)if(links){
    const kept=links.filter(e=>ids.has(e.targetId))
    if(kept.length!==links.length)steps.push(changedEdges(id,links,kept))
  }
  return steps
}
module.exports={normalizeTags,readMeta,validateMeta,writeMeta,planLinks,danglingEdges}
