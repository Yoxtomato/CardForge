const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const tmp = path.resolve(__dirname, '..', '.tmp')
fs.mkdirSync(tmp, { recursive: true })
const root = fs.mkdtempSync(path.join(tmp, 'study-cards-'))
process.env.CARDFORGE_DATA_DIR = root
test.before(t => t.diagnostic(`Database fixtures in ${root}`))
const { StudyLibrary } = require('./library.cjs')
const { CardStore } = require('./card-store.cjs')

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(root, 'case-'))
  const filename = path.join(dir, 'library.sqlite')
  let lib = new StudyLibrary(filename)
  t.after(() => lib.close())
  lib.create('甲', dir)
  function reopen() {
    lib.close()
    lib = new StudyLibrary(filename)
    return lib
  }
  return { dir, lib, study: lib.selected(), reopen }
}

function create(title, relation = 'root', targetId = null, overrides = {}) {
  return { type: 'create', title, body: '', color: 0, x: -60.5, y: 13.25, relation, targetId, ...overrides }
}

test('demo-only cards keep their source through color, delete, edit, undo and reopen',t=>{
  const {lib,study,reopen}=fixture(t)
  const store=new CardStore(lib)
  const command=action=>store.command(study,action).cards
  const demoHtml='<button onclick="this.textContent=2">1</button>'
  assert.throws(()=>command(create('', 'root',null,{demoHtml:'a'.repeat(120001)})),/120000/)
  assert.throws(()=>command(create('','root',null,{demoHtml:'x\0'})),/演示/)
  const [card]=command(create('','root',null,{demoHtml}))
  const edit={type:'edit',id:card.id,title:'',body:'',color:3}
  assert.equal(command(edit)[0].demoHtml,demoHtml)
  assert.throws(()=>command({...edit,demoHtml:''}),/标题或正文/)
  assert.deepEqual(command({type:'delete',id:card.id}),[])
  assert.equal(command({type:'undo'})[0].demoHtml,demoHtml)
  assert.equal(command({...edit,body:'转为文字',demoHtml:''})[0].demoHtml,undefined)
  const [restored]=command({type:'undo'})
  assert.equal(restored.demoHtml,demoHtml)
  assert.deepEqual(new CardStore(reopen()).list(study).cards,[restored])
})

test('adding cards preserves a reopened L01 catalog, PDF state, view and detached document identities', t => {
  const { dir, lib, study, reopen } = fixture(t)
  const files = ['教材', '附录'].map(name => path.join(dir, name + '.pdf'))
  for (const file of files) fs.copyFileSync(path.join(__dirname, 'examples', 'zh-01.pdf'), file)
  lib.add(study, files)
  const [a, b] = lib.state().current.books
  lib.save(study, { x: 123, y: -56, z: 1.4, width: .42, open: false }, a.id,
    { page: 2, offset: .34, left: .05, zoom: 1.2 })
  lib.remove(study, b.id)
  const original = lib.state()
  const v1 = reopen()
  assert.equal(v1.db.prepare("SELECT name FROM sqlite_schema WHERE name='cards'").get(), undefined)
  const store = new CardStore(v1)
  assert.deepEqual(v1.state(), original)
  assert.deepEqual(store.list(study), { cards: [], canUndo: false, canRedo: false, focusId: null })
  const { focusId } = store.command(study, create('标题'))
  const { cards } = store.command(study, create('', 'child', focusId, { body: '注释\n第二行' }))
  const restored = reopen()
  const again = new CardStore(restored)
  assert.equal(restored.db.prepare('PRAGMA user_version').get().user_version, 1)
  assert.deepEqual(restored.state(), original)
  assert.deepEqual(again.list(study), { cards, canUndo: false, canRedo: false, focusId: null })
  restored.remove(study, a.id)
  assert.deepEqual(again.list(study).cards, cards)
  restored.add(study, [b.path])
  assert.equal(restored.state().current.activeId, b.id)
  assert.deepEqual(restored.db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('siblings follow their target, children append, and wrapping replaces the original slot and anchor', t => {
  const { lib, study } = fixture(t)
  const store = new CardStore(lib)
  const add = (...args) => store.command(study, create(...args)).focusId
  const siblings = parent => store.list(study).cards.filter(c => c.parent === parent).map(c => [c.id, c.order])
  const card = id => store.list(study).cards.find(c => c.id === id)
  const a = add('甲')
  const c = add('丙')
  const b = add('乙', 'sibling', a, { x: 300, y: -50 })
  assert.deepEqual(siblings(null), [[a, 0], [b, 1], [c, 2]])
  const first = add('1', 'child', b)
  const last = add('3', 'child', b)
  const middle = add('2', 'sibling', first)
  const leaf = add('叶', 'child', middle)
  assert.deepEqual(siblings(b), [[first, 0], [middle, 1], [last, 2]])
  const sub = add('二', 'parent', middle)
  assert.deepEqual(siblings(b), [[first, 0], [sub, 1], [last, 2]])
  assert.deepEqual(siblings(sub), [[middle, 0]])
  assert.deepEqual(siblings(middle), [[leaf, 0]])
  const newRoot = add('总', 'parent', b)
  assert.deepEqual(siblings(null), [[a, 0], [newRoot, 1], [c, 2]])
  assert.deepEqual([card(newRoot).x, card(newRoot).y], [300, -50])
  assert.deepEqual(siblings(newRoot), [[b, 0]])
  const complete = store.list(study).cards
  assert.equal(store.command(study, { type: 'undo' }).focusId, b)
  assert.deepEqual([card(b).x, card(b).y], [300, -50])
  assert.equal(store.command(study, { type: 'undo' }).focusId, middle)
  assert.deepEqual(siblings(b), [[first, 0], [middle, 1], [last, 2]])
  store.command(study, { type: 'redo' })
  assert.deepEqual(store.command(study, { type: 'redo' }).cards, complete)
})

test('deleting a branch, undo, redo and a full history round trip keep all identities and text', t => {
  const { lib, study } = fixture(t)
  const store = new CardStore(lib)
  const run = action => store.command(study, action)
  const root = run(create('根')).focusId
  const branch = run(create('分支', 'child', root)).focusId
  const other = run(create('保留', 'child', root)).focusId
  const leaf = run(create('叶子', 'child', branch)).focusId
  const body = '  内容\n第二行 <p>hello</p> 😀\n'.repeat(1200)
  const edited = run({ type: 'edit', id: leaf, title: '', body, color: 5 })
  assert.equal(edited.cards.find(c => c.id === leaf).body, body)
  const colored = run({ type: 'edit', id: leaf, title: '', body, color: 0 })
  const deleted = run({ type: 'delete', id: branch })
  assert.equal(deleted.focusId, root)
  assert.deepEqual(deleted.cards.map(c => [c.id, c.order]), [[root, 0], [other, 0]])
  const restored = run({ type: 'undo' })
  assert.equal(restored.focusId, branch)
  assert.deepEqual(restored.cards, colored.cards)
  assert.deepEqual(run({ type: 'undo' }).cards, edited.cards)
  for (let i = 0; i < 5; i++) run({ type: 'undo' })
  assert.deepEqual(store.list(study), { cards: [], canUndo: false, canRedo: true, focusId: null })
  for (let i = 0; i < 6; i++) run({ type: 'redo' })
  assert.deepEqual(store.list(study).cards, colored.cards)
  assert.deepEqual(run({ type: 'redo' }), deleted)
  assert.deepEqual(run({ type: 'delete', id: root }).cards, [])
  assert.deepEqual(run({ type: 'undo' }).cards, deleted.cards)
})

test('tutorials, inactive studies and foreign cards cannot be targeted, including through history', t => {
  const { lib, dir, study: a, reopen } = fixture(t)
  const store = new CardStore(lib)
  const id = store.command(a, create('一')).focusId
  const first = store.list(a)
  lib.create('乙', dir)
  const b = lib.selected()
  assert.throws(() => store.list(a))
  assert.throws(() => store.command(a, { type: 'undo' }))
  assert.throws(() => store.command(a, create('旧窗口')))
  const second = store.command(b, create('二')).cards
  for (const relation of ['root', 'child', 'parent', 'sibling']) {
    assert.throws(() => store.command(b, create('跨集', relation, id)))
  }
  assert.throws(() => store.command(b, { type: 'edit', id, title: '覆盖', body: '', color: 4 }))
  assert.throws(() => store.command(b, { type: 'delete', id }))
  assert.deepEqual(store.command(b, { type: 'undo' }).cards, [])
  for (const sample of ['zh', 'en']) {
    lib.select(sample)
    assert.throws(() => store.command(sample, create('教学')))
    assert.throws(() => store.list(sample))
    assert.throws(() => store.command(b, { type: 'redo' }))
  }
  lib.select(a)
  assert.deepEqual(store.list(a), first)
  lib.select(b)
  assert.deepEqual(store.command(b, { type: 'redo' }).cards, second)
  const restored = reopen()
  const again = new CardStore(restored)
  assert.deepEqual(again.list(b).cards, second)
  restored.select(a)
  assert.deepEqual(again.list(a).cards, first.cards)
  assert.equal(again.list(a).canUndo, false)
  assert.equal(again.list(a).canRedo, false)
})

test('moving a root persists one placement, protects its children and can be undone as a unit',t=>{
  const {lib,study,reopen}=fixture(t)
  const db=new CardStore(lib)
  const cmd=action=>db.command(study,action)
  const a=cmd(create('移动')).focusId
  const b=cmd(create('原位')).focusId
  const c=cmd(create('子卡','child',a)).focusId
  const initial=db.list(study).cards
  const move={type:'move',id:a,x:-193.75,y:800,keep:[{id:b,x:-60.5,y:123.75}]}
  for(const invalid of [{id:c},{x:NaN},{y:Infinity},{id:'不存在'},{keep:[{id:a,x:2,y:3}]},{keep:[{id:c,x:-60.5,y:2}]}]){
    assert.throws(()=>cmd({...move,...invalid}))
  }
  assert.deepEqual(db.list(study).cards,initial)
  const result=cmd(move)
  assert.equal(result.focusId,a)
  assert.deepEqual(result.cards[2],initial[2])
  assert.deepEqual(result.cards.slice(0,2).map(v=>[v.x,v.y,v.layer]),[[-193.75,800,2],[-60.5,123.75,1]])
  assert.deepEqual(cmd({type:'undo'}).cards,initial)
  assert.deepEqual(cmd({type:'redo'}).cards,result.cards)
  cmd({type:'delete',id:a})
  assert.deepEqual(cmd({type:'undo'}).cards,result.cards)
  const higher=cmd(create('新上级','parent',a))
  assert.equal(higher.cards[0].layer,2)
  assert.deepEqual(cmd({type:'undo'}).cards,result.cards)
  const raised=cmd({type:'move',id:b,x:32,y:18})
  assert.equal(raised.cards[1].layer,3)
  assert.deepEqual(new CardStore(reopen()).list(study).cards,raised.cards)
})

test('group drag keeps stacking order, validates all roots, and replays in one step',t=>{
  const {lib,study,reopen}=fixture(t)
  const store=new CardStore(lib)
  const run=action=>store.command(study,action)
  const a=run(create('甲')).focusId, b=run(create('乙')).focusId
  const c=run(create('邻居')).focusId, child=run(create('子卡','child',a)).focusId
  const before=run({type:'move',id:a,x:1,y:2}).cards
  const action={type:'move',id:a,x:11,y:22,group:[{id:b,x:-50.5,y:33.25}],keep:[{id:c,x:-60.5,y:84}]}
  for(const id of [a,child,c,'missing'])assert.throws(()=>run({...action,group:[{id,x:3,y:4}]}))
  assert.deepEqual(store.list(study).cards,before)
  const result=run(action)
  assert.deepEqual(result.movedIds,[a,b])
  assert.deepEqual(result.cards.slice(0,3).map(p=>[p.x,p.y,p.layer]),[[11,22,4],[-50.5,33.25,3],[-60.5,84,1]])
  assert.deepEqual(result.cards[3],before[3])
  const undo=run({type:'undo'})
  assert.deepEqual(undo.cards,before)
  assert.deepEqual(undo.movedIds,[a,b])
  assert.deepEqual(run({type:'redo'}).cards,result.cards)
  assert.deepEqual(new CardStore(reopen()).list(study).cards,result.cards)
})

test('a failed drag keeps coordinates and history intact, including the first schema change',t=>{
  const {lib,study}=fixture(t)
  const store=new CardStore(lib)
  const before=store.command(study,create('根'))
  const action={type:'move',id:before.focusId,x:13,y:17}
  lib.db.exec("CREATE TEMP TRIGGER block BEFORE UPDATE OF x ON cards BEGIN SELECT RAISE(ABORT,'reject'); END")
  assert.throws(()=>store.command(study,action),/reject/)
  assert.equal(lib.db.prepare("SELECT 1 FROM pragma_table_info('cards') WHERE name='layer'").get(),undefined)
  assert.deepEqual(store.list(study).cards,before.cards)
  lib.db.exec('DROP TRIGGER block')
  assert.deepEqual(store.command(study,{type:'undo'}).cards,[])
})

test('invalid commands and unchanged edits preserve redo, while a new edit replaces it', t => {
  const { lib, study } = fixture(t)
  const store = new CardStore(lib)
  const run = action => store.command(study, action)
  const title = '字'.repeat(249) + '😀'
  const id = run(create(title)).focusId
  const edit = { type: 'edit', id, title, body: '', color: 0 }
  run({ ...edit, body: '新正文' })
  run({ type: 'undo' })
  const before = store.list(study)
  assert.equal(before.canRedo, true)
  for (const fields of [
    { title: title + '超' }, { title: '  ', body: '\r\n' }, { title: null }, { body: 13 },
    { color: -1 }, { color: 6 }, { color: 2.5 }, { color: '0' }, { body: '零\0字符' }
  ]) {
    assert.throws(() => run({ ...edit, ...fields }))
    assert.throws(() => run({ ...create('测试'), ...fields }))
  }
  for (const fields of [{ x: NaN }, { y: Infinity }, { x: '12' }, { relation: 'child' }, { relation: 'other' }])
    assert.throws(() => run({ ...create('测试'), ...fields }))
  for (const action of [null, {}, { type: 'delete', id: null }, { type: 'bad' }]) assert.throws(() => run(action))
  assert.equal(run(edit).focusId, id)
  assert.deepEqual(store.list(study), before)
  assert.equal(run({ ...edit, color: 1 }).canRedo, false)
  assert.equal(run({ type: 'redo' }).cards[0].color, 1)
})

test('SQL failures roll back sibling shifts and leave undo and redo available', t => {
  const { lib, study } = fixture(t)
  const store = new CardStore(lib)
  const run = action => store.command(study, action)
  const a = run(create('一')).focusId
  run(create('三'))
  run(create('二', 'sibling', a))
  run({ type: 'undo' })
  const before = store.list(study)
  lib.db.exec("CREATE TEMP TRIGGER reject_insert BEFORE INSERT ON cards BEGIN SELECT RAISE(ABORT,'test failure'); END")
  assert.throws(() => run({ type: 'redo' }), /test failure/)
  assert.throws(() => run(create('另一张', 'sibling', a)), /test failure/)
  assert.deepEqual(store.list(study), before)
  lib.db.exec('DROP TRIGGER reject_insert')
  assert.deepEqual(run({ type: 'redo' }).cards.map(c => c.title), ['一', '二', '三'])
})

test('branch batches update partial fields, inherit color and undo and redo in one step', t => {
  const { lib, study, reopen } = fixture(t)
  const store = new CardStore(lib)
  const run = action => store.command(study, action)
  const root = run(create('树')).focusId
  const branch = run(create('目标', 'child', root, { body:'原文', color:2 })).focusId
  const sibling = run(create('旁支', 'child', root)).focusId
  run({ type:'move', id:root, x:850, y:-120 })
  const before = store.list(study)
  const result = store.batch(study, branch, [
    { type:'edit', id:branch, color:4, title:'新标题' },
    { type:'create', key:'p', parentId:branch, body:'$x^2$' },
    { type:'create', key:'q', parentId:'@p', title:'例题' },
    { type:'create', key:'r', parentId:branch, title:'同级', color:0 }
  ])
  const row = id => result.cards.find(c => c.id === id)
  const [p,q,r] = result.created.map(c => c.id)
  assert.deepEqual(result.created.map(c => c.key), ['p','q','r'])
  assert.deepEqual(result.updated, [branch])
  assert.deepEqual(row(root), before.cards.find(c => c.id === root))
  assert.deepEqual(row(sibling), before.cards.find(c => c.id === sibling))
  assert.equal(row(branch).body, '原文')
  assert.deepEqual([row(p).parent, row(q).parent, row(r).parent], [branch,p,branch])
  assert.deepEqual([row(p).color, row(q).color, row(r).color], [4,4,0])
  assert.equal(row(r).order, 1)
  assert.deepEqual(run({type:'undo'}).cards, before.cards)
  assert.deepEqual(run({type:'redo'}).cards, result.cards)
  assert.deepEqual(new CardStore(reopen()).list(study).cards, result.cards)
})

test('invalid or interrupted batch rolls back all changes without disturbing redo history', t => {
  const { lib, study } = fixture(t)
  const store = new CardStore(lib)
  const root = store.command(study, create('树')).focusId
  const branch = store.command(study, create('目标','child',root)).focusId
  const last = store.command(study, create('新卡'))
  store.command(study, { type:'undo' })
  const before = store.list(study)
  const edit = { type:'edit', id:branch, title:'改动' }
  const add = { type:'create', key:'a', parentId:branch, title:'新子卡' }
  for (const operations of [
    [], Array(51).fill(edit), [edit,add,{ ...add,key:'b',parentId:root }],
    [add,{ ...edit,id:root }], [edit,edit], [add,add], [edit,{ ...add,key:'@x' }],
    [edit,{ ...add,parentId:'@a' }], [add,{ type:'edit',id:branch }],
    [add,{ ...edit,title:'目标' }], [add,{ ...edit,color:6 }], [add,{ ...edit,parent:null }],
    [add,{ type:'delete',id:branch }], [add,null]
  ]) {
    assert.throws(() => store.batch(study, branch, operations))
    assert.deepEqual(store.list(study), before)
  }
  lib.db.exec("CREATE TEMP TRIGGER fail_batch BEFORE INSERT ON cards BEGIN SELECT RAISE(ABORT,'test failure'); END")
  assert.throws(() => store.batch(study,branch,[edit,add]), /test failure/)
  assert.deepEqual(store.list(study), before)
  lib.db.exec('DROP TRIGGER fail_batch')
  assert.deepEqual(store.command(study,{type:'redo'}).cards,last.cards)
})

test('null batch target creates exactly one tree without access to existing cards', t => {
  const { lib, study } = fixture(t)
  const store = new CardStore(lib)
  const first = { type:'create', key:'first', parentId:null, title:'新树' }
  const child = { ...first, key:'next', parentId:'@first', title:'子卡' }
  const result = store.batch(study, null, [first,child])
  const root = result.created[0].id
  assert.equal(result.cards[0].color, 1)
  assert.equal(result.cards[1].parent, root)
  assert.throws(() => store.batch(study, null, [first,{...child,parentId:null}]))
  assert.throws(() => store.batch(study, null, [first,{...child,parentId:root}]))
  assert.throws(() => store.batch(study, null, [{type:'edit', id:root, body:'正文'}]))
  assert.throws(() => store.batch(study, root, [first]))
  assert.throws(() => store.batch(study, 'missing', [first]))
  assert.deepEqual(store.command(study,{type:'undo'}).cards, [])
  assert.deepEqual(store.command(study,{type:'redo'}).cards, result.cards)
})

function structure(t) {
  const { lib, study, reopen } = fixture(t)
  const store = new CardStore(lib)
  const run = action => store.command(study, action)
  const add = (label, parent) => run(create(label, parent ? 'child' : 'root', parent)).focusId
  const root = add('中心'), other = add('独立'), a = add('甲',root), b = add('乙',root), c = add('丙',root)
  const d = add('丁',a), e = add('戊',other)
  const state = () => store.list(study)
  const siblings = parent => {
    const rows = state().cards.filter(card => card.parent === parent)
    assert.deepEqual(rows.map(c => c.order), rows.map((_, i) => i))
    return rows.map(c => c.id)
  }
  const node = id => state().cards.find(c => c.id === id)
  return {lib,study,reopen,store,run,root,other,a,b,c,d,e,state,siblings,node}
}

test('movement uses the final zero-based slot and keeps the branch, identity and placement through replay and reopen', t=>{
  const {study,reopen,run,root,other,a,b,c,d,e,state,siblings,node} = structure(t)
  const before = state().cards
  const move = (id,parentId,index) => run({type:'reparent',id,parentId,index})
  assert.equal(move(a,root,2).focusId,a)
  assert.deepEqual(siblings(root),[b,c,a])
  move(c,root,0)
  assert.deepEqual(siblings(root),[c,b,a])
  move(a,other,0)
  assert.deepEqual(siblings(root),[c,b])
  assert.deepEqual(siblings(other),[a,e])
  assert.equal(node(d).parent,a)
  const result = run({type:'reparent',id:a,parentId:null,x:-456.5,y:832})
  assert.deepEqual(siblings(null),[root,other,a])
  assert.deepEqual(siblings(other),[e])
  assert.deepEqual([node(a).x,node(a).y,node(a).layer],[-456.5,832,2])
  move(a,null,0)
  assert.deepEqual(siblings(null),[a,root,other])
  assert.deepEqual([node(a).x,node(a).y,node(a).layer],[-456.5,832,2])
  move(a,root)
  assert.equal(node(a).layer,0)
  assert.equal(run({type:'undo'}).focusId,a)
  assert.deepEqual(run({type:'undo'}).cards,result.cards)
  for (let i=0;i<4;i++) run({type:'undo'})
  assert.deepEqual(state().cards,before)
  for (let i=0;i<4;i++) run({type:'redo'})
  assert.deepEqual(new CardStore(reopen()).list(study).cards,result.cards)
})

test('invalid targets, cycles, out-of-range slots or positions and unchanged drops do not consume history', t=>{
  const {run,root,other,a,b,d,state} = structure(t)
  const op={type:'reparent',id:a,parentId:root}
  const committed = run({...op,parentId:other})
  run({type:'undo'})
  const before=state()
  for (const bad of [
    {id:'missing'},{parentId:'missing'},{parentId:a},{parentId:d},{id:root,parentId:d},
    {index:-1},{index:3},{index:1.2},{index:null},{index:NaN},{index:'1'},
    {x:0,y:0},{parentId:null},{parentId:null,x:1},{parentId:null,x:Infinity,y:0},
    {parentId:null,x:0,y:-1e9-1},{type:'arrange',id:b}
  ]) assert.throws(()=>run({...op,...bad}))
  run({...op,index:0})
  assert.deepEqual(state(),before)
  assert.deepEqual(run({type:'redo'}).cards,committed.cards)
})

test('whole map arrange clears free placement once and restores every layer on undo and redo',t=>{
  const {store,study,root,other,run,state} = structure(t)
  const before = run({type:'move',id:root,x:55.125,y:-4})
  const result = run({type:'arrange'})
  assert.ok(result.arranged)
  assert.deepEqual(result.cards.filter(c=>!c.parent).map(c=>[c.x,c.y,c.layer]),[[0,0,0],[0,0,0]])
  assert.deepEqual(run({type:'arrange'}).cards,result.cards)
  const undo=run({type:'undo'})
  assert.ok(undo.arranged)
  assert.deepEqual(undo.cards,before.cards)
  assert.ok(run({type:'redo'}).arranged)
  assert.deepEqual(state().cards,result.cards)
  run({type:'undo'})
  const planned = store.previewStructure(study,null,[{type:'arrange'}],{whole:true})
  assert.deepEqual(planned,[{type:'arrange',movedIds:[root,other]}])
  const arranged = store.batch(study,null,[{type:'arrange'}],{whole:true})
  assert.ok(arranged.arranged)
  assert.deepEqual(arranged.cards,result.cards)
  assert.deepEqual(run({type:'undo'}).cards,before.cards)
  assert.ok(run({type:'redo'}).arranged)
})

test('branch-scoped structure preview, move and delete enforce the anchor, descendants and authorization', t=>{
  const {store,study,root,other,a,b,c,d,e,run,state,siblings} = structure(t)
  const move={type:'reparent',id:a,parentId:b}
  const del={type:'delete',id:b}
  const before=state()
  for(const ops of [
    [],[del,{type:'create',title:'新'}],[move,{type:'edit',id:c,title:'新'}],
    [move,{...move,id:b,parentId:d}],[{...move,id:root}],[{...move,id:e}],
    [{...move,parentId:other}],[{...move,parentId:null,x:0,y:0}],
    [{...del,id:root}],[{...del,id:other}],[del,move],[del,{...del,id:b}],
    [{type:'position',id:root,x:1,y:2}],[{type:'arrange'}]
  ]){
    assert.throws(()=>store.previewStructure(study,root,ops,{whole:true}))
    assert.throws(()=>store.batch(study,root,ops,{whole:true}))
  }
  assert.throws(()=>store.batch(study,null,[del]))
  assert.throws(()=>store.previewStructure(study,null,[move]))
  const plan=store.previewStructure(study,root,[move,del])
  assert.equal(plan[0].before.parentId,root)
  assert.equal(plan[0].after.parentId,b)
  assert.deepEqual(plan[1].deletedIds,[b,a,d])
  assert.deepEqual(state(),before)
  const result=store.batch(study,root,[move,del])
  assert.equal(result.moved,undefined)
  assert.deepEqual(result.movedIds,[a])
  assert.deepEqual(result.deletedIds,[b,a,d])
  assert.deepEqual(result.created,[])
  assert.deepEqual(result.updated,[])
  assert.deepEqual(siblings(root),[c])
  assert.deepEqual(siblings(other),[e])
  assert.deepEqual(run({type:'undo'}).cards,before.cards)
  assert.deepEqual(run({type:'redo'}).cards,result.cards)
})

test('whole map previews do not write to SQLite, and a failed batch leaves both history stacks and schema intact', t=>{
  const {store,lib,study,root,other,a,b,c,d,e,run,state,siblings,node}=structure(t)
  const options={whole:true}
  const ops=[{type:'position',id:root,x:100,y:-40},{type:'reparent',id:a,parentId:other,index:0},
    {type:'reparent',id:b,parentId:null,x:-23.25,y:43},{type:'delete',id:c}]
  const previous=run({type:'edit',id:a,title:'改名',body:'',color:0})
  run({type:'undo'})
  const before=state()
  const count=()=>lib.db.prepare('SELECT total_changes() AS n').get().n
  const n=count()
  const plan=store.previewStructure(study,null,ops,options)
  assert.deepEqual(plan.map(p=>p.type),ops.map(p=>p.type))
  assert.equal(count(),n)
  assert.equal(plan[2].before.index,0)
  assert.equal(plan[2].after.index,2)
  assert.deepEqual(state(),before)
  assert.throws(()=>store.batch(study,null,[{type:'arrange'},ops[0]],options))
  assert.throws(()=>store.batch(study,null,[{...ops[0],id:a}],options))
  lib.db.exec("CREATE TEMP TRIGGER fail_delete BEFORE DELETE ON cards BEGIN SELECT RAISE(ABORT,'reject'); END")
  assert.throws(()=>store.batch(study,null,ops,options),/reject/)
  assert.equal(lib.db.prepare("SELECT 1 FROM pragma_table_info('cards') WHERE name='layer'").get(),undefined)
  assert.deepEqual(state(),before)
  lib.db.exec('DROP TRIGGER fail_delete')
  assert.deepEqual(run({type:'redo'}).cards,previous.cards)
  run({type:'undo'})
  const result=store.batch(study,null,ops,options)
  assert.deepEqual(result.movedIds,[root,a,b])
  assert.deepEqual(result.deletedIds,[c])
  assert.deepEqual(siblings(null),[root,other,b])
  assert.deepEqual(siblings(other),[a,e])
  assert.equal(node(d).parent,a)
  assert.ok(node(b).layer>node(root).layer)
  assert.deepEqual(run({type:'undo'}).cards,before.cards)
  assert.deepEqual(run({type:'redo'}).cards,result.cards)
})

test('an image and a PDF excerpt keep their identities through reparent, batch delete, undo and reopening', async t=>{
  const { PortableLibrary } = require('./portable-library.cjs')
  const dir = fs.mkdtempSync(path.join(root,'portable-'))
  const open = () => PortableLibrary.open(path.join(dir,'study-library.sqlite'),path.join(dir,'学习集'))
  let lib = await open()
  t.after(()=>lib.close())
  const {id,sources} = lib.state().current
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
  const image = lib.pasteImage(id,png,{x:21.5,y:90}).focusId
  const source = String(sources[0].id)
  const target = String(sources[1].id)
  const ops = [{type:'reparent',id:image,parentId:target},{type:'reparent',id:source,parentId:image}]
  const batch = ops=>lib.file.notes.batch(lib.file.internal,null,ops,{whole:true})
  const changed = batch(ops)
  assert.ok(lib.image(id,image).equals(png))
  const deleted = batch([{type:'delete',id:image}])
  assert.deepEqual(deleted.deletedIds,[image,source])
  assert.throws(()=>lib.image(id,image))
  assert.deepEqual(lib.card(id,{type:'undo'}).cards,changed.cards)
  lib.close()
  lib = await open()
  assert.deepEqual(lib.cards(id).cards,changed.cards)
  assert.deepEqual(lib.state().current.sources,sources)
  assert.ok(lib.image(id,image).equals(png))
})

test('tutorial copies retain edits, keep examples separate and never reseed an emptied set', t=>{
  const {lib,reopen} = fixture(t)
  const source = require('./examples/zh.json').cards
  const original = JSON.stringify(source)
  lib.select('zh')
  const store=new CardStore(lib)
  store.prepareTutorial('zh',source)
  const root=String(source[0].id)
  const saved=store.command('zh',{type:'edit',id:root,title:'我的笔记',body:'测试',color:1})
  assert.equal(saved.cards.length,22)
  lib.select('en')
  store.prepareTutorial('en',require('./examples/en.json').cards)
  assert.equal(store.list('en').cards.length,22)
  assert.throws(()=>store.list('zh'))
  const next=reopen()
  const after=new CardStore(next)
  next.select('zh')
  after.prepareTutorial('zh',source)
  assert.deepEqual(after.list('zh').cards,saved.cards)
  after.command('zh',{type:'delete',id:root})
  after.prepareTutorial('zh',source)
  assert.equal(after.list('zh').cards.length,0)
  assert.deepEqual(after.command('zh',{type:'undo'}).cards,saved.cards)
  assert.equal(JSON.stringify(source),original)
  assert.equal(next.state().sets.length,1)
})
