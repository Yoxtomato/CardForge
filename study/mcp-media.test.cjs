const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const test=require('node:test')
const {session}=require('./mcp-bridge.cjs')
const {tools}=require('./mcp-server.cjs')
const {PortableLibrary}=require('./portable-library.cjs')

const tmp=path.resolve(__dirname,'..','.tmp')
fs.mkdirSync(tmp,{recursive:true})
const dir=fs.mkdtempSync(path.join(tmp,'study-mcp-media-'))
process.env.CARDFORGE_DATA_DIR=dir
const imagePng='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const image={type:'create',key:'photo',parentId:'1100',imagePng}
const demo={type:'create',key:'wave',parentId:'1100',demoHtml:'<button onclick="this.innerText=1">0</button>'}
test.before(t=>t.diagnostic('MCP media fixtures in '+dir))
async function fixture(t){
  const root=fs.mkdtempSync(path.join(dir,'case-'))
  const db=await PortableLibrary.open(path.join(root,'study-library.sqlite'),path.join(root,'学习集'))
  t.after(()=>db.close())
  const access=session(db,'1100')
  const read=(args={})=>access.prepare('cardforge_read',args).commit(null).result
  const write=(operations,requestId='insert',revision=read().revision)=>access.prepare('cardforge_apply',{
    studyId:'zh',branchId:'1100',requestId,revision,operations
  })
  return {db,read,write,root,files:()=>fs.readdirSync(path.join(db.state().current.folder,'图片'))}
}

test('MCP text, photo and demo share one batch, parent keys, replay and undo history',async t=>{
  const [create,edit]=tools.find(t=>t.name==='cardforge_apply').inputSchema.properties.operations.items.oneOf
  assert.ok(create.properties.imageFile&&create.properties.imagePng&&create.properties.demoHtml)
  assert.ok(edit.properties.demoHtml&&!edit.properties.imageFile&&!edit.properties.imagePng)
  const {db,read,write,files}=await fixture(t)
  const initial=read()
  const ops=[
    {type:'create',key:'heading',parentId:'1100',title:'振动实验'},
    {...image,parentId:'@heading',imagePng:'data:image/png;base64,'+imagePng},
    {...demo,parentId:'@photo'}
  ]
  const task=write(ops)
  assert.equal(task.review,undefined)
  const {result,state}=task.commit()
  const [,photo,wave]=result.created
  assert.equal(files().length,1)
  assert.equal(write(ops,'insert',initial.revision).cached.replayed,true)
  assert.equal(files().length,1)
  const current=read()
  const cards=new Map(current.cards.map(c=>[c.id,c]))
  assert.deepEqual(cards.get(photo.id).image,{width:1,height:1})
  assert.equal(cards.get(photo.id).parentId,result.created[0].id)
  assert.equal(cards.get(wave.id).parentId,photo.id)
  assert.equal(cards.get(wave.id).demoHtml,demo.demoHtml)
  assert.ok(!JSON.stringify(current).includes(imagePng))
  db.card('zh',{type:'undo'})
  assert.deepEqual(read().cards,initial.cards)
  assert.equal(files().length,1)
  assert.deepEqual(db.card('zh',{type:'redo'}).cards,state.cards)
  assert.equal(db.image('zh',photo.id).toString('base64'),imagePng)
  assert.throws(()=>write([{type:'edit',id:photo.id,demoHtml:demo.demoHtml}],'bad'),/图片卡/)
  const change={type:'edit',id:wave.id,demoHtml:'<p>changed</p>'}
  const update=write([change],'update')
  assert.deepEqual(update.review.edits[0].fields,[['demoHtml',demo.demoHtml,change.demoHtml]])
  update.commit()
  const remove=write([{...change,title:'练习',demoHtml:''}],'remove')
  remove.commit()
  assert.equal(read().cards.find(c=>c.id===wave.id).demoHtml,undefined)
  db.card('zh',{type:'undo'})
  assert.equal(read().cards.find(c=>c.id===wave.id).demoHtml,change.demoHtml)
  db.select('en')
  db.select('zh')
  assert.equal(db.image('zh',photo.id).toString('base64'),imagePng)
  assert.equal(db.cards('zh').cards.find(c=>c.id===wave.id).demoHtml,change.demoHtml)
})

test('MCP image path is reviewed before file access and never stored as a card field',{skip:process.platform!=='win32'},async t=>{
  const {root,read,write,files}=await fixture(t)
  const imageFile=path.join(root,'尚未创建.png')
  const op={type:'create',parentId:'1100',key:'photo',title:'示意图',imageFile}
  const task=write([op])
  assert.deepEqual(task.review.images,[{key:'photo',title:'示意图',file:imageFile}])
  assert.deepEqual(files(),[])
  fs.writeFileSync(imageFile,Buffer.from(imagePng,'base64'))
  const saved=task.commit()
  assert.equal(files().length,1)
  assert.ok(!JSON.stringify([saved,read()]).includes('尚未创建'))
})

test('MCP aborts image writes and DDL together on failed file or SQLite transaction',async t=>{
  const {db,root,read,write,files}=await fixture(t)
  const before=read()
  const bad=path.join(root,'bad.png')
  fs.writeFileSync(bad,'not a PNG')
  if(process.platform==='win32'){
    const task=write([image,{type:'create',key:'bad',parentId:'1100',imageFile:bad}])
    assert.throws(()=>task.commit(),e=>/无法导入图片/.test(e.message)&&!e.message.includes(root))
    assert.deepEqual(files(),[])
  }
  db.file.db.exec("CREATE TEMP TRIGGER refuse BEFORE INSERT ON cards WHEN NEW.title='fail' BEGIN SELECT RAISE(ABORT,'test failure'); END")
  assert.throws(()=>write([image,demo,{type:'create',key:'bad',parentId:'1100',title:'fail'}]).commit(),/test failure/)
  assert.deepEqual(files(),[])
  assert.deepEqual(read(),before)
  assert.equal(db.file.db.prepare('PRAGMA user_version').get().user_version,1)
  assert.equal(db.file.db.prepare("SELECT name FROM pragma_table_info('cards') WHERE name='demo_html'").get(),undefined)
})

test('MCP rejects invalid sources, mixed card types, out-of-scope operations and oversized diagrams',async t=>{
  const {read,write,files}=await fixture(t)
  const initial=read()
  const paths=['https://example.org/photo.png','C:photo.png','\\\\server\\share\\p.jpg','\\\\?\\C:\\p.png',
    'C:\\x\\..\\p.png','D:\\aux.png','C:\\foo.txt:hidden.png','C:\\foo\u202ejpg.png','D:\\x.exe']
  for(const imageFile of paths)
    assert.throws(()=>write([{type:'create',key:'photo',parentId:'1100',imageFile}]),/路径/)
  for(const op of [{...image,parentId:'1200'},{...image,imagePng:'abc!'},{...image,imageFile:'C:\\p.png'},
    {...demo,imagePng},{...image,imagePng:'data:image/jpeg;base64,'+imagePng},
    {...demo,demoHtml:' '},{...demo,demoHtml:''},{...demo,demoHtml:'x'.repeat(120001)},
    {...demo,demoHtml:'x\0y'},{type:'edit',id:'1100',imagePng}])assert.throws(()=>write([op]))
  assert.throws(()=>write(Array.from({length:9},(_,i)=>({...image,key:'i'+i}))),/8/)
  assert.deepEqual(files(),[])
  assert.deepEqual(read(),initial)
})

test('MCP read page size includes demo source without skipping large cards',async t=>{
  const {read,write}=await fixture(t)
  const demoHtml='a'.repeat(120000)
  const {result}=write([{...demo,demoHtml},{...demo,key:'other',demoHtml}]).commit()
  const first=read(),second=read({offset:first.nextOffset}),third=read({offset:second.nextOffset})
  assert.deepEqual(second.cards.map(c=>c.id),[result.created[0].id])
  assert.deepEqual(third.cards.map(c=>c.id),[result.created[1].id])
  const pages=[first,second,third]
  while(pages.at(-1).nextOffset!==null)pages.push(read({offset:pages.at(-1).nextOffset}))
  const ids=pages.flatMap(page=>page.cards.map(c=>c.id))
  assert.equal(new Set(ids).size,first.total)
  assert.equal(ids.length,first.total)
})
