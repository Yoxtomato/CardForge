const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const test=require('node:test')
const {session}=require('./mcp-bridge.cjs')
const {tools}=require('./mcp-server.cjs')
const {PortableLibrary}=require('./portable-library.cjs')

const temp=path.resolve(__dirname,'..','.tmp')
fs.mkdirSync(temp,{recursive:true})
const root=fs.mkdtempSync(path.join(temp,'study-mcp-'))
process.env.CARDFORGE_DATA_DIR=root
test.before(t=>t.diagnostic('MCP fixtures in '+root))
async function fixture(t){
  const dir=fs.mkdtempSync(path.join(root,'case-'))
  const db=await PortableLibrary.open(path.join(dir,'study-library.sqlite'),path.join(dir,'学习集'))
  t.after(()=>db.close())
  const open=scope=>{
    const access=session(db,scope)
    const read=()=>access.prepare('cardforge_read',{}).commit(null).result
    const write=(ops,opts={})=>access.prepare('cardforge_apply',{
      studyId:'zh',branchId:scope,revision:read().revision,requestId:'batch',
      operations:ops,...opts
    })
    return {read,write}
  }
  return {db,open}
}

test('MCP structural operations never cross a granted subtree or a narrower request boundary',async t=>{
  const {db,open}=await fixture(t)
  const {read,write}=open('1100')
  const original=db.cards('zh')
  assert.equal(read().cards[0].isRoot,false)
  assert.ok(!read().cards.some(c=>c.id==='1200'))
  const del={type:'delete',id:'1110'}
  const move={type:'reparent',id:'1110',parentId:'1120'}
  const denied=[
    [{...del,id:'1100'}],[{...del,id:'1200'}],[{...move,parentId:'1200'}],
    [{...move,parentId:null,x:0,y:10}],[{...move,parentId:'1111'}],
    [{type:'arrange'}],[{type:'position',id:'1110',x:100,y:10}],
    [{...del,whole:true}],[move,{type:'edit',id:'1110',title:'不能混用'}],
    [move,{type:'delete',id:'1100'}],[{...move,index:-1}],[{...move,x:10}]
  ]
  for(const ops of denied)assert.throws(()=>write(ops))
  assert.throws(()=>write([del],{branchId:null}),/授权/)
  assert.throws(()=>write([del],{branchId:'1110'}),/分支/)
  assert.throws(()=>open(null).write([move],{branchId:'1110'}),/分支/)
  assert.deepEqual(db.cards('zh'),original)
})

test('MCP preview follows the operation sequence, rechecks revisions and replays only identical requests',async t=>{
  const {db,open}=await fixture(t)
  const {read,write}=open('1100')
  const ops=[
    {type:'reparent',id:'1111',parentId:'1120',index:1},
    {type:'delete',id:'1110'}
  ]
  const original=db.cards('zh')
  const stale=write(ops)
  const [placed,removed]=stale.review.structure
  assert.equal(placed.after.index,1)
  assert.equal(placed.after.parentLabel,read().cards.find(c=>c.id==='1120').title)
  assert.equal(removed.count,2)
  assert.deepEqual(db.cards('zh'),original)
  const changed=read().cards.find(c=>c.id==='1112')
  db.card('zh',{...changed,type:'edit',body:'手动保存'})
  assert.throws(()=>stale.commit(),/变化/)
  const revision=read().revision
  const {result}=write(ops,{revision}).commit()
  assert.deepEqual(result.deletedIds,['1110','1112'])
  assert.deepEqual(result.movedIds,['1111'])
  assert.equal(write(ops,{revision}).cached.replayed,true)
  assert.throws(()=>write([ops[0]],{revision}),/requestId/)
  db.card('zh',{type:'undo'})
  assert.equal(read().cards.find(c=>c.id==='1112').body,'手动保存')
  assert.throws(()=>open('1100').write(ops,{revision}),/变化/)
})

test('MCP whole map allows detaching, positioning, arranging and deleting a root with confirmation',async t=>{
  const schema=tools.find(tool=>tool.name==='cardforge_apply').inputSchema
  assert.deepEqual(schema.properties.operations.items.oneOf.map(s=>s.properties.type.enum[0]),
    ['create','edit','resize','reparent','position','delete','arrange','link','unlink'])
  const {db,open}=await fixture(t)
  const {read,write}=open(null)
  const root={type:'reparent',id:'1110',parentId:null,x:-25,y:100}
  const arrange={type:'arrange'}
  assert.throws(()=>write([root,arrange]))
  const task=write([root,{type:'position',id:'1110',x:440,y:111}])
  assert.equal(task.review.structure[1].before.x,-25)
  task.commit()
  const placed=read().cards.find(c=>c.id==='1110')
  assert.equal(placed.isRoot,true)
  assert.equal(placed.manual,true)
  assert.equal(placed.x,440)
  const clean=write([arrange],{requestId:'clean'})
  assert.ok(clean.review.structure[0].count>=1)
  clean.commit()
  assert.equal(read().cards.find(c=>c.id==='1110').manual,false)
  const remove=write([{type:'delete',id:'1110'}],{requestId:'delete'})
  assert.equal(remove.review.structure[0].count,3)
  db.select('en')
  assert.throws(()=>remove.commit(),/切换/)
})
