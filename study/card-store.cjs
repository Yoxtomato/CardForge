const { randomUUID } = require('node:crypto')
const { hasImages, upgradeImages } = require('./image-store.cjs')
const {normalizeTags,readMeta,writeMeta,planLinks,danglingEdges}=require('./card-meta.cjs')
const {hasWidth,hasSource,checkedWidth,checkedSource,writeProperties}=require('./card-properties.cjs')

function content({ title, body, color, demoHtml }, image=false) {
  if (typeof title !== 'string' || typeof body !== 'string' || title.includes('\0') || body.includes('\0'))
    throw Error('请输入有效的卡片文字')
  if (demoHtml !== undefined && (typeof demoHtml !== 'string' || demoHtml.length > 120000 ||
      demoHtml.includes('\0') || demoHtml && !demoHtml.trim()))
    throw Error('演示代码应为非空文本，最多 120000 个字符')
  if (image && demoHtml) throw Error('图片卡不能同时添加演示')
  if (!image && !title.trim() && !body.trim() && !demoHtml) throw Error('请填写标题或正文')
  if (title.length > 500 || [...title].length > 250) throw Error('卡片标题最多 250 个字符')
  if (!Number.isInteger(color) || color < 0 || color > 5) throw Error('请选择有效的卡片颜色')
  return { title, body, color, ...(demoHtml !== undefined ? { demoHtml } : {}) }
}

// Bound each study's session history, always keeping the latest operation undoable.
function historySize(change) {
  const size = card => 128 + (card.title?.length || 0) + (card.body?.length || 0) + (card.demoHtml?.length || 0)
    + (card.tags?JSON.stringify(card.tags).length:0) + (card.links?JSON.stringify(card.links).length:0)
    + (card.source?JSON.stringify(card.source).length:0)
  if (change.type === 'batch') return change.steps.reduce((total, step) => total + historySize(step), 0)
  return change.moves ? change.moves.length*180 : change.rows
    ? change.rows.reduce((total, row) => total + size(row), 0)
    : size(change.before) + size(change.after)
}

function remember(undo, change) {
  change.size = historySize(change)
  undo.push(change)
  let remaining = 4 * 1024 * 1024 // Approximate UTF-16 code units.
  for (let i = undo.length - 1; i >= 0; i--) {
    remaining -= undo[i].size
    if (i < undo.length - 1 && (remaining < 0 || undo.length - i > 100)) {
      undo.splice(0, i + 1)
      break
    }
  }
}

const structuralFields = new Map([
  ['reparent', ['id', 'parentId', 'index', 'x', 'y']],
  ['position', ['id', 'x', 'y']],
  ['arrange', []],
  ['delete', ['id']]
])

function validPoint({ x, y }) {
  return [x, y].every(v => Number.isFinite(v) && Math.abs(v) <= 1e9)
}

// Work only on fresh, detached row objects. Preview and commit use this same
// planner. No SQLite mutation, including DDL, is needed to inspect a batch.
function planStructure(cards, branchId, operations, whole, allowNoop = false) {
  if (!Array.isArray(operations) || !(operations.length >= 1 && operations.length <= 50))
    throw Error('每批需要 1 到 50 个操作')
  if (branchId === null && !whole) throw Error('需要整张脑图授权')
  const members = new Map(), children = new Map()
  const siblings = parent => {
    if (!children.has(parent)) children.set(parent, [])
    return children.get(parent)
  }
  let layer = 1
  // #rows returns parents before children in sibling order.
  for (const card of cards) {
    if (branchId !== null && card.id !== branchId && !members.has(card.parent)) continue
    members.set(card.id, card)
    siblings(card.parent).push(card)
    layer = Math.max(layer, card.layer)
  }
  if (branchId !== null && !members.has(branchId)) throw Error('指定的分支不存在')
  const steps = [], preview = [], movedIds = new Set(), deletedIds = []
  const placement = ({ parent, order, x, y, layer }) => ({ parent, order, x, y, layer })
  const describe = ({ parent, order, x, y }) => ({ parentId:parent, index:order, x, y })
  function remove(card) {
    const old = siblings(card.parent)
    old.splice(card.order, 1)
    for (let i = card.order; i < old.length; i++) old[i].order = i
  }
  function noop() {
    if (!allowNoop) throw Error('卡片位置或顺序没有变化')
  }
  for (const op of operations) {
    const fields = structuralFields.get(op?.type)
    if (!fields || Object.keys(op).some(k => k !== 'type' && !fields.includes(k)))
      throw Error('结构操作不能混用其他操作或字段')
    const { type, id } = op
    if (type === 'arrange') {
      if (branchId !== null || operations.length !== 1) throw Error('自动整理只能单独对整张脑图执行')
      const moves = []
      for (const root of siblings(null)) {
        const { id, x, y, layer } = root
        if (!x && !y && !layer) continue
        moves.push({ id, before:{ x, y, layer }, after:{ x:0, y:0, layer:0 } })
        movedIds.add(id)
      }
      if (!moves.length) { noop(); continue }
      steps.push({ type, moves, focus:null, undoFocus:null })
      preview.push({ type, movedIds:[...movedIds] })
      continue
    }
    const card = members.get(id)
    if (!card || id === branchId) throw Error('只能调整指定分支的下级卡片')
    const before = placement(card)
    if (type === 'delete') {
      const rows = [card]
      // Preserve stable IDs and image references. Restore parents first.
      for (const node of rows) {
        for (const child of siblings(node.id)) rows.push(child)
        members.delete(node.id)
        deletedIds.push(node.id)
      }
      remove(card)
      steps.push({ type, rows, focus:card.parent, undoFocus:id })
      preview.push({ type, id, before:describe(before), deletedIds:rows.map(c => c.id) })
      continue
    }
    let after
    if (type === 'position') {
      if (branchId !== null || card.parent !== null || !validPoint(op))
        throw Error('只能在整张脑图中指定独立卡片的有效位置')
      if (card.layer && card.x === op.x && card.y === op.y) { noop(); continue }
      after = { ...before, x:op.x, y:op.y, layer:++layer }
    } else {
      const parent = op.parentId
      const supplied = 'x' in op || 'y' in op
      if (parent === null) {
        if (branchId !== null) throw Error('分支授权不能移出独立卡片')
        if (supplied ? !validPoint(op) : card.parent !== null || op.index === undefined)
          throw Error('请为独立卡片指定有效的画布位置')
      } else {
        if (!members.has(parent)) throw Error('父卡片不在指定分支内')
        if (supplied) throw Error('子卡位置由父卡自动排版')
        for (let node = members.get(parent); node; node = members.get(node.parent)) {
          if (node === card) throw Error('不能把卡片放到自身或下级卡片中')
        }
      }
      const target = siblings(parent)
      const count = target.length - Number(parent === card.parent)
      const order = op.index === undefined ? count : op.index
      if (!Number.isInteger(order) || order < 0 || order > count) throw Error('同级顺序超出范围')
      if (card.parent === parent && card.order === order &&
          (!supplied || (card.layer && card.x === op.x && card.y === op.y))) { noop(); continue }
      after = { ...before, parent, order, layer:parent === null ? card.layer : 0 }
      if (supplied) Object.assign(after, { x:op.x, y:op.y, layer:++layer })
      remove(card)
      target.splice(order, 0, card)
      for (let i = order + 1; i < target.length; i++) target[i].order = i
    }
    Object.assign(card, after)
    steps.push({ type, id, before, after, focus:id, undoFocus:id })
    movedIds.add(id)
    preview.push({ type, id, before:describe(before), after:describe(after) })
  }
  return { steps, preview, movedIds:[...movedIds], deletedIds }
}

class CardStore {
  constructor(library) {
    this.library = library
    this.db = library.db
    this.histories = new Map()
    library.transaction(() => this.db.exec(`
      CREATE TABLE IF NOT EXISTS cards (
        study TEXT NOT NULL REFERENCES studies(id), id TEXT NOT NULL,
        title TEXT NOT NULL CHECK(length(title)<=250), body TEXT NOT NULL,
        color INTEGER NOT NULL CHECK(color BETWEEN 0 AND 5),
        parent TEXT, x REAL NOT NULL, y REAL NOT NULL,
        ordinal INTEGER NOT NULL CHECK(ordinal>=0),
        PRIMARY KEY(study,id),
        FOREIGN KEY(study,parent) REFERENCES cards(study,id)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS cards_siblings ON cards(study,parent,ordinal);
    `))
  }

  // The existence of the study, even with zero remaining cards, marks a completed import.
  prepareTutorial(id, source) {
    if (!['zh','en'].includes(id) || this.library.selected()!==id) throw Error('请选择教学学习集')
    if (this.db.prepare('SELECT 1 FROM studies WHERE id=?').get(id)) return
    this.library.transaction(()=>{
      this.db.prepare('INSERT INTO studies VALUES (?,?,?,?,NULL)').run(id,id,'','{}')
      const insert=this.db.prepare('INSERT INTO cards(study,id,title,body,color,parent,x,y,ordinal) VALUES (?,?,?,?,?,?,0,0,?)')
      const orders=new Map(), palette=new Map()
      for (const n of source) {
        const parent=n.parent==null?null:String(n.parent)
        const order=orders.get(parent)||0
        orders.set(parent,order+1)
        const color=parent===null?1:parent===String(source[0].id)?[1,3,5,4,2,0][order%6]:palette.get(parent)
        palette.set(String(n.id),color)
        insert.run(id,String(n.id),n.title,n.body,color,parent,order)
      }
    })
  }

  // A null root requests the complete forest. Ancestors precede their children so
  // a deleted branch can be restored in order, and removed in reverse order.
  #rows(study, root = null) {
    const layer=this.#hasLayer()?'c.layer':'0'
    const demo=this.#hasDemo()?',c.demo_html AS demoHtml':''
    const width=hasWidth(this.db)?',c.manual_width AS width':''
    const source=hasSource(this.db)?',c.source_json AS source':''
    // In SQLite CROSS JOIN fixes the join order. Visit each queued parent
    // first, then look up its children by (study,parent) in cards_siblings.
    // A reordered inner join can rescan the whole study for every parent.
    const rows=this.db.prepare(`
      WITH RECURSIVE tree(id, depth) AS (
        SELECT id, 0 FROM cards WHERE study=? AND ${root === null ? 'parent IS NULL' : 'id=?'}
        UNION ALL
        SELECT c.id, t.depth+1 FROM tree t CROSS JOIN cards c ON c.study=? AND c.parent=t.id
      )
      SELECT c.id,title,body,color,parent,x,y,ordinal AS "order",${layer} AS layer${demo}${width}${source}
      FROM tree t CROSS JOIN cards c ON c.study=? AND c.id=t.id
      ORDER BY depth,parent,ordinal
    `).all(study, ...(root === null ? [] : [root]), study, study).map(row => ({ ...row }))
    if(hasImages(this.db)){
      const images=new Map(this.db.prepare('SELECT card,id,width,height FROM card_images WHERE study=?').all(study)
        .map(({card,...image})=>[card,image]))
      for(const row of rows)if(images.has(row.id))row.image=images.get(row.id)
    }
    if(demo)for(const row of rows)if(!row.demoHtml)delete row.demoHtml
    if(width||source)for(const row of rows){
      if(row.width===null)delete row.width
      if(row.source===null)delete row.source
      else if(row.source!==undefined)row.source=JSON.parse(row.source)
    }
    readMeta(this.db,study,rows)
    return rows
  }

  list(study) {
    this.library.study(study)
    const history = this.histories.get(study)
    return { cards: this.#rows(study), canUndo: !!history?.undo.length, canRedo: !!history?.redo.length, focusId: null }
  }

  #card(study, id, fields) {
    const row = typeof id === 'string' && this.db.prepare(`SELECT ${fields} FROM cards WHERE study=? AND id=?`).get(study, id)
    if (!row) throw Error('在当前学习集中找不到这张卡片')
    return row
  }

  // v1 (text) and v2 (images) share the same optional placement column.
  // Add it only as part of a successful first drag, inside the command transaction.
  #hasDemo(){
    return !!this.db.prepare("SELECT 1 FROM pragma_table_info('cards') WHERE name='demo_html'").get()
  }

  #writeDemo(study,id,code){
    if(!this.#hasDemo())this.db.exec("ALTER TABLE cards ADD COLUMN demo_html TEXT NOT NULL DEFAULT '' CHECK(length(demo_html)<=120000)")
    this.db.prepare('UPDATE cards SET demo_html=? WHERE study=? AND id=?').run(code,study,id)
  }

  #hasLayer(){
    return !!this.db.prepare("SELECT 1 FROM pragma_table_info('cards') WHERE name='layer'").get()
  }

  #move(study, {id,x,y,group=[],keep=[]}) {
    if(!Array.isArray(keep)||!Array.isArray(group))throw Error('无效的卡片位置')
    const layers=this.#hasLayer()
    const seen=new Set()
    const moves=[]
    const top=layers ? this.db.prepare('SELECT coalesce(max(layer),0) AS n FROM cards WHERE study=?').get(study).n : 0
    for(const p of [{id,x,y},...group,...keep]){
      if(!p || seen.has(p.id) || !validPoint(p))
        throw Error('卡片位置不正确')
      seen.add(p.id)
      const {parent,ordinal,...before}=this.#card(study,p.id,layers?'parent,ordinal,x,y,layer':'parent,ordinal,x,y,0 AS layer')
      if(parent!==null)throw Error('只有无上级的卡片可以自由移动')
      if(moves.length>group.length && (before.layer || before.x!==p.x))throw Error('其他卡片的位置已变化')
      // Previously automatic neighbours keep their on-screen positions if
      // moving the root would otherwise push them away or pull them back.
      const after={x:p.x,y:p.y,layer:1}
      moves.push({id:p.id,ordinal,before,after})
    }
    const selected=moves.slice(0,group.length+1)
    if(selected.every(({before,after})=>before.layer>0 && before.x===after.x && before.y===after.y))return null
    const movedIds=selected.map(p=>p.id)
    // Raise the entire selection, keeping its previous stacking order even
    // when a different card was grabbed. Neighbours stay on layer 1.
    selected.sort((a,b)=>a.before.layer-b.before.layer || a.ordinal-b.ordinal)
    selected.forEach((p,i)=>{p.after.layer=Math.max(top,1)+1+i})
    return {type:'move',moves,movedIds,focus:id,undoFocus:id}
  }

  #create(study, action, image) {
    const { relation, targetId = null } = action
    if (!['root', 'sibling', 'child', 'parent'].includes(relation) || (relation === 'root') !== (targetId === null))
      throw Error('请选择有效的卡片层级')
    const target = targetId === null ? null : this.#card(study, targetId, 'parent,x,y,ordinal'+(this.#hasLayer()?',layer':''))
    const parent = relation === 'child' ? targetId : target?.parent ?? null
    const wrapped = relation === 'parent' ? targetId : null
    let { x = 0, y = 0 } = action
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error('卡片位置不正确')
    let order
    if (wrapped) {
      order = target.ordinal
      x = target.x
      y = target.y
    } else if (relation === 'sibling') {
      order = target.ordinal + 1
    } else {
      order = this.db.prepare('SELECT count(*) AS n FROM cards WHERE study=? AND parent IS ?').get(study, parent).n
    }
    const card = { id: randomUUID(), ...content(action,image), parent, x, y, order }
    if(action.width!=null)card.width=checkedWidth(action.width)
    if(action.source!==undefined){
      card.source=checkedSource(action.source)
      this.library.book(study,card.source.doc)
    }
    if(action.tags!==undefined){
      const tags=normalizeTags(action.tags)
      if(tags.length)card.tags=tags
    }
    if(wrapped && parent===null && target.layer)card.layer=target.layer
    if(image)card.image=image
    return { type: 'create', rows: [card], wrapped, undoFocus: targetId, focus: card.id }
  }

  #change(study, action, image) {
    if (action?.type === 'reparent' || action?.type === 'arrange')
      return planStructure(this.#rows(study), null, [action], true, true).steps[0]
    if (action?.type === 'move') return this.#move(study,action)
    if (action?.type === 'create') return this.#create(study, action,image)
    if (action?.type === 'edit') {
      const { id } = action
      const before = this.#card(study, id, 'title,body,color')
      const existing=this.#hasDemo()?this.#card(study,id,'demo_html').demo_html:''
      before.demoHtml=existing
      const after = content({...before,...action,demoHtml:action.demoHtml===undefined?existing:action.demoHtml},
        hasImages(this.db) && this.db.prepare('SELECT 1 FROM card_images WHERE study=? AND card=?').get(study,id))
      // A color or title edit should not retain another copy of a long body.
      for (const field of Object.keys(after)) {
        if (before[field] === after[field]) {
          delete before[field]
          delete after[field]
        }
      }
      if(action.width!==undefined){
        const width=checkedWidth(action.width)
        const old=hasWidth(this.db)?this.#card(study,id,'manual_width').manual_width:null
        if(width!==old){
          before.width=old
          after.width=width
        }
      }
      if(action.tags!==undefined){
        const snapshot={id}
        readMeta(this.db,study,[snapshot])
        const tags=normalizeTags(action.tags)
        if(JSON.stringify(tags)!==JSON.stringify(snapshot.tags||[])){
          before.tags=snapshot.tags||[]
          after.tags=tags
        }
      }
      if (!Object.keys(after).length) return null
      return { type: 'edit', id, before, after, undoFocus: id, focus: id }
    }
    if(action?.type==='widthSelection'){
      const {ids}=action
      const width=checkedWidth(action.width)
      if(!Array.isArray(ids)||!ids.length||ids.some(id=>typeof id!=='string'||!id)||
          new Set(ids).size!==ids.length)throw Error('请重新选择要调整宽度的卡片')
      // A marquee targets the exact hits, including selected descendants. Do
      // not use the subtree operations or keep copies of the cards' contents.
      const column=hasWidth(this.db)?'manual_width':'NULL'
      const read=this.db.prepare('SELECT '+column+' AS width FROM cards WHERE study=? AND id=?')
      const steps=[]
      for(const id of ids){
        const before=read.get(study,id)
        if(!before)throw Error('选中的卡片已变化，请重新框选')
        if(before.width!==width)steps.push({type:'edit',id,before:{width:before.width},after:{width}})
      }
      return steps.length?{type:'batch',steps,widthIds:ids.slice(),focus:null,undoFocus:null}:null
    }
    if (action?.type === 'delete') {
      const { id } = action
      this.#card(study, id, 'id')
      const rows = this.#rows(study, id)
      return { type: 'delete', rows, undoFocus: id, focus: rows[0].parent }
    }
    throw Error('不支持的卡片操作')
  }

  #apply(study, change, reverse) {
    if (change.type === 'batch') {
      const steps = reverse ? change.steps.slice().reverse() : change.steps
      for (const step of steps) this.#apply(study, step, reverse)
      return
    }
    if (change.type === 'reparent' || change.type === 'position') {
      const { id } = change
      const from = reverse ? change.after : change.before
      const to = reverse ? change.before : change.after
      if (from.parent !== to.parent || from.order !== to.order) {
        // Remove from the old list first. The destination index is final,
        // even when the card moves forward among its original siblings.
        this.db.prepare('UPDATE cards SET ordinal=ordinal-1 WHERE study=? AND parent IS ? AND ordinal>?')
          .run(study, from.parent, from.order)
        this.db.prepare('UPDATE cards SET ordinal=ordinal+1 WHERE study=? AND parent IS ? AND ordinal>=? AND id<>?')
          .run(study, to.parent, to.order, id)
      }
      const result = this.db.prepare('UPDATE cards SET parent=?,ordinal=?,x=?,y=? WHERE study=? AND id=? AND parent IS ? AND ordinal=?')
        .run(to.parent, to.order, to.x, to.y, study, id, from.parent, from.order)
      if (result.changes !== 1) throw Error('卡片层级已变化，请重新选择')
      if (from.layer !== to.layer) {
        this.#ensureLayer()
        this.db.prepare('UPDATE cards SET layer=? WHERE study=? AND id=?').run(to.layer, study, id)
      }
      return
    }
    if(change.type==='move' || change.type==='arrange'){
      this.#ensureLayer()
      const move=this.db.prepare('UPDATE cards SET x=?,y=?,layer=? WHERE study=? AND id=? AND parent IS NULL')
      for(const step of change.moves){
        const {x,y,layer}=reverse?step.before:step.after
        if(move.run(x,y,layer,study,step.id).changes!==1)throw Error('卡片层级已变化，不能移动')
      }
      return
    }
    if (change.type === 'edit') {
      writeMeta(this.db,study,change.id,reverse?change.before:change.after)
      writeProperties(this.db,study,change.id,reverse?change.before:change.after)
      const { title, body, color, demoHtml } = reverse ? change.before : change.after
      if(demoHtml!==undefined)this.#writeDemo(study,change.id,demoHtml)
      this.db.prepare(`UPDATE cards SET title=coalesce(?,title),body=coalesce(?,body),color=coalesce(?,color)
        WHERE study=? AND id=?`).run(title ?? null, body ?? null, color ?? null, study, change.id)
      return
    }
    const { rows, wrapped } = change
    const root = rows[0]
    const adding = (change.type === 'create') !== reverse
    // Inserting a parent replaces one sibling slot without shifting its neighbors.
    if (!wrapped) {
      this.db.prepare('UPDATE cards SET ordinal=ordinal+? WHERE study=? AND parent IS ? AND ordinal>=?')
        .run(adding ? 1 : -1, study, root.parent, root.order + (adding ? 0 : 1))
    }
    if (adding) {
      const insert = this.db.prepare(`INSERT INTO cards(study,id,title,body,color,parent,x,y,ordinal)
        VALUES (?,?,?,?,?,?,?,?,?)`)
      for (const c of rows) {
        insert.run(study, c.id, c.title, c.body, c.color, c.parent, c.x, c.y, c.order)
        writeMeta(this.db,study,c.id,c)
        writeProperties(this.db,study,c.id,c)
        if(c.demoHtml)this.#writeDemo(study,c.id,c.demoHtml)
        if(c.layer)this.db.prepare('UPDATE cards SET layer=? WHERE study=? AND id=?').run(c.layer,study,c.id)
        if(c.image){
          upgradeImages(this.db)
          this.db.prepare('INSERT INTO card_images VALUES(?,?,?,?,?)').run(study,c.id,c.image.id,c.image.width,c.image.height)
        }
      }
    }
    if (wrapped) {
      this.db.prepare('UPDATE cards SET parent=?,ordinal=? WHERE study=? AND id=?')
        .run(adding ? root.id : root.parent, adding ? 0 : root.order, study, wrapped)
    }
    if (!adding) {
      const remove = this.db.prepare('DELETE FROM cards WHERE study=? AND id=?')
      for (let i = rows.length - 1; i >= 0; i--) remove.run(study, rows[i].id)
    }
  }

  #ensureLayer() {
    if(!this.#hasLayer())this.db.exec('ALTER TABLE cards ADD COLUMN layer INTEGER NOT NULL DEFAULT 0 CHECK(layer>=0)')
  }

  previewStructure(study, branchId, operations, options = {}) {
    this.library.study(study)
    return planStructure(this.#rows(study), branchId, operations, options.whole === true).preview
  }

  // Resolve existing targets against the original branch. Local keys only
  // refer to earlier creates in this transaction and never become card IDs.
  batch(study, branchId, operations, options = {}) {
    if (!Array.isArray(operations) || !operations.length || operations.length > 50)
      throw Error('每批需要 1 到 50 个操作')
    return this.#commit(study, null, () => {
      if(operations.some(op=>['link','unlink'].includes(op?.type))){
        const steps=planLinks(this.#rows(study),branchId,operations,options.whole===true)
        const change={type:'batch',steps,focus:steps[0].id,undoFocus:steps[0].id}
        this.#apply(study,change,false)
        return {change,result:{created:[],updated:steps.map(step=>step.id)}}
      }
      if (operations.some(op => structuralFields.has(op?.type))) {
        const { steps, movedIds, deletedIds } = planStructure(this.#rows(study), branchId, operations, options.whole === true)
        const change = { type:'batch', steps, focus:steps.at(-1).focus, undoFocus:steps[0].undoFocus }
        this.#apply(study, change, false)
        return { change, result:{ created:[], updated:[], movedIds, deletedIds } }
      }
      const members = new Map()
      if (branchId !== null) {
        if (typeof branchId !== 'string' || !branchId) throw Error('请指定有效的分支')
        for (const card of this.#rows(study)) {
          if (card.id === branchId || members.has(card.parent)) members.set(card.id, card)
        }
        if (!members.has(branchId)) throw Error('指定的分支不存在')
      }
      const additions = new Map(), edits = new Set(), steps = []
      for (const op of operations) {
        const creating = op?.type === 'create'
        const fields = creating ? ['key','parentId'] : ['id']
        if ((!creating && op?.type !== 'edit') || Object.keys(op).some(k =>
          !['type','title','body','color','demoHtml','tags',...fields].includes(k))) throw Error('无效的批量卡片操作')
        let step
        if (creating) {
          const { key, parentId, title = '', body = '' } = op
          if (typeof key !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(key) || additions.has(key))
            throw Error('新卡片的 key 无效或重复')
          const root = branchId === null && steps.length === 0
          const parent = typeof parentId === 'string' && (parentId.startsWith('@')
            ? additions.get(parentId.slice(1)) : members.get(parentId))
          if (root ? parentId !== null : !parent) throw Error('父卡片不在指定分支内或尚未创建')
          const color = op.color === undefined ? (root ? 1 : parent.color) : op.color
          step = this.#create(study, { relation: root ? 'root' : 'child', targetId: root ? null : parent.id,
            title, body, color, demoHtml:op.demoHtml,tags:op.tags }, options.images?.get(key))
          additions.set(key, step.rows[0])
        } else {
          const old = members.get(op.id)
          if (!old) throw Error('只能修改指定分支内已有的卡片')
          if (edits.has(op.id)) throw Error('同一批中不能重复修改一张卡片')
          step = this.#change(study, { ...old, ...op })
          if (!step) throw Error('卡片修改内容为空或没有变化')
          edits.add(op.id)
          Object.assign(old, step.after)
        }
        this.#apply(study, step, false)
        steps.push(step)
      }
      return {
        change: { type: 'batch', steps, undoFocus: branchId, focus: branchId ?? steps[0].focus },
        result: { created: Array.from(additions, ([key, card]) => ({ key, id: card.id })), updated: [...edits] }
      }
    })
  }

  paste(study,rows,point,addImage){
    if(!rows.length||!validPoint(point))throw Error('粘贴位置无效')
    return this.#commit(study,null,()=>{
      const steps=[],ids=new Map(),roots=[]
      for(const c of rows){
        const parent=ids.get(c.parent)
        // A pasted copy can belong to a different study and document namespace.
        const step=this.#create(study,{...c,source:undefined,relation:parent?'child':'root',targetId:parent||null,
          x:parent?0:point.x-110,y:parent?0:point.y-28},c.png?addImage(c.png):null)
        ids.set(c.id,step.focus)
        if(!parent)roots.push(step.focus)
        this.#apply(study,step,false)
        steps.push(step)
      }
      for(const c of rows)if(c.links){
        const links=c.links.filter(e=>ids.has(e.targetId)).map(e=>({...e,targetId:ids.get(e.targetId)}))
        if(links.length){
          const step={type:'edit',id:ids.get(c.id),before:{links:[]},after:{links}}
          this.#apply(study,step,false)
          steps.push(step)
        }
      }
      return {change:{type:'batch',steps,focus:roots[0],undoFocus:null},result:{pasted:roots}}
    })
  }

  command(study, action, image=null) {
    if(['link','unlink'].includes(action?.type))return this.batch(study,null,[action],{whole:true})
    if(action?.type==='deleteSelection'&&Array.isArray(action.ids))
      return this.batch(study,null,action.ids.map(id=>({type:'delete',id})),{whole:true})
    if (action?.type === 'moveSelection' && Array.isArray(action.operations) &&
        action.operations.every(op => op?.type === 'reparent' || op?.type === 'position'))
      return this.batch(study, null, action.operations, {whole:true})
    return this.#commit(study, action, () => {
      const change = this.#change(study, action, image)
      if (change) this.#apply(study, change, false)
      return { change }
    })
  }

  #commit(study, action, execute) {
    // Copy only the stack references. A failed transaction must leave both stacks intact.
    const previous = this.histories.get(study)
    const undo = previous?.undo.slice() ?? []
    const redo = previous?.redo.slice() ?? []
    const state = this.library.transaction(() => {
      this.library.study(study)
      const reverse = action?.type === 'undo'
      const replay = reverse || action?.type === 'redo'
      let { change, result } = replay ? { change: (reverse ? undo : redo).pop() } : execute()
      if(!replay&&(change?.type==='delete'||result?.deletedIds?.length)){
        const extra=danglingEdges(this.#rows(study))
        if(extra.length){
          for(const step of extra)this.#apply(study,step,false)
          change={type:'batch',focus:change.focus,undoFocus:change.undoFocus,steps:[change,...extra]}
        }
      }
      let focusId = null
      if (change) {
        if (replay) this.#apply(study, change, reverse)
        focusId = reverse ? change.undoFocus : change.focus
        if (replay) (reverse ? redo : undo).push(change)
        else {
          remember(undo, change)
          redo.length = 0
        }
      } else if (!replay) focusId = action.id ?? null
      const arranged = action?.type === 'arrange' || change?.type === 'arrange' ||
        (change?.type === 'batch' && change.steps[0].type === 'arrange')
      return { cards: this.#rows(study), canUndo: !!undo.length, canRedo: !!redo.length, focusId, ...result,
        ...(arranged ? {arranged:true} : {}),
        ...(change?.widthIds ? {widthIds:change.widthIds} : {}),
        ...(change?.type==='move'?{moved:true,movedIds:change.movedIds}:{}) }
    })
    this.histories.set(study, { undo, redo })
    return state
  }
}

module.exports = { CardStore }
