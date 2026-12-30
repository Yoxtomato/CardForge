const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {PortableLibrary}=require('./portable-library.cjs')
const {session}=require('./mcp-bridge.cjs')

test('MCP scoped links, query and tag filters, review, replay, unlink and undo',async t=>{
  const tmp=path.resolve(__dirname,'..','.tmp')
  fs.mkdirSync(tmp,{recursive:true})
  const dir=fs.mkdtempSync(path.join(tmp,'study-links-'))
  process.env.CARDFORGE_DATA_DIR=dir
  t.diagnostic(dir)
  const db=await PortableLibrary.open(path.join(dir,'study-library.sqlite'),path.join(dir,'学习集'))
  t.after(()=>db.close())
  const access=session(db,'1100')
  const read=(args={})=>access.prepare('cardforge_read',args).commit('1120').result
  const write=(requestId,operations,branchId='1100',revision=read().revision)=>access.prepare('cardforge_apply',{
    studyId:'zh',revision,branchId,requestId,operations
  })
  const tags=['#Wave','公式']
  const tagged=write('tag',[{type:'create',key:'one',parentId:'1100',title:'SINE',tags},
    {type:'edit',id:'1111',tags,body:'SinE graph'}])
  assert.equal(tagged.review.edits[0].fields.at(-1)[0],'tags')
  tagged.commit()
  const page=read({tag:'#wave',query:'sine',limit:1})
  assert.equal(page.nextOffset,1)
  assert.equal(read({query:'waVe'}).total,2)
  assert.equal(read({tag:'wa'}).total,0)
  assert.equal(read({tag:'Wave',offset:1}).cards[0].id,'1111')
  const link={type:'link',id:'1111',targetId:'1120',label:'推导',bidirectional:true}
  assert.throws(()=>write('scope',[{...link,targetId:'1200'}]))
  assert.throws(()=>write('scope',[link],'1110'))
  const task=write('link',[link])
  assert.match(task.review.edits[0].fields[0][2],/双向.*推导/)
  task.commit()
  assert.equal(write('link',[link],'1100',page.revision).cached.replayed,true)
  const source=()=>read({query:'sine graph'}).cards[0]
  assert.equal(source().links[0].targetId,'1120')
  const sub=read({branchId:'1110'})
  assert.equal(sub.selectedId,null)
  assert.ok(!JSON.stringify(sub).includes('1120'))
  write('unlink',[{type:'unlink',id:'1111',targetId:'1120'}]).commit()
  assert.equal(source().links,undefined)
  db.card('zh',{type:'undo'})
  assert.equal(source().links[0].label,'推导')
})
