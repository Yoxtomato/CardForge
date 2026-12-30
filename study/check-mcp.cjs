const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')

module.exports=async(win,profile)=>{
  assert.equal(profile,process.env.CARDFORGE_DATA_DIR)
  const run=expr=>win.webContents.executeJavaScript(expr)
  const click=sel=>run('document.querySelector('+JSON.stringify(sel)+').click()')
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  async function wait(expr){
    for(let i=0;i<150;i++){if(await run(expr))return;await delay(80)}
    throw Error('Timeout '+expr+' '+await run("document.querySelector('#notice').textContent"))
  }
  const shot=async name=>{
    await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})
    await delay(350)
    const im=await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})
    fs.writeFileSync(path.join(profile,name+'.png'),im.toPNG())
  }
  const client=spawn(process.execPath,[path.join(__dirname,'mcp-server.cjs')],{
    windowsHide:true,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stdio:['pipe','pipe','inherit']
  })
  const lines=createInterface({input:client.stdout})[Symbol.asyncIterator]()
  let seq=0
  async function rpc(method,params){
    const id=++seq
    client.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n')
    const line=await lines.next()
    assert.ok(!line.done,'MCP server quit')
    const reply=JSON.parse(line.value)
    assert.equal(reply.id,id)
    assert.ok(reply.result,JSON.stringify(reply.error))
    return reply.result
  }
  async function tool(name,args={},error){
    const result=await rpc('tools/call',{name:'cardforge_'+name,arguments:args})
    const text=result.content[0].text
    if(error){assert.ok(result.isError,text);assert.match(text,error);return}
    assert.ok(!result.isError,text)
    return JSON.parse(text)
  }
  async function grant(kind){
    await click('#mcp')
    await wait("document.querySelector('#mcpAccess').open")
    if(kind==='Branch')await shot('mcp-access')
    await click('#mcp'+kind)
    await wait("document.querySelector('#mcp').getAttribute('aria-pressed')==='true'")
  }
  const idle="!document.body.inert && !document.querySelector('dialog[open]')"
  async function reviewed(branchId,requestId,operations,{decline=false,removed=0,shotName,contains}={}){
    const {studyId,revision}=await tool('read')
    const args={studyId,branchId,revision,requestId,operations}
    const pending=tool('apply',args,decline?/取消/:null).then(value=>({value}),error=>({error}))
    await wait("document.querySelector('#mcpReview').open")
    if(contains)assert.ok((await run("document.querySelector('#mcpDiff').textContent")).includes(contains))
    if(removed){
      assert.equal(await run("document.querySelector('#mcpApprove').textContent"),'确认删除 '+removed+' 张')
      assert.ok(await run("document.querySelector('#mcpApprove').classList.contains('danger')"))
    }
    if(shotName)await shot(shotName)
    await click(decline?'#mcpReject':'#mcpApprove')
    const {value,error}=await pending
    if(error)throw error
    await wait(idle)
    if(decline)assert.equal((await tool('read')).revision,revision)
    else assert.ok((await tool('apply',args)).replayed)
    return value
  }
  try{
    const init=await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'1'}})
    assert.equal(init.protocolVersion,'2025-06-18')
    client.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
    const {tools}=await rpc('tools/list',{})
    assert.deepEqual(tools.map(t=>t.name),['cardforge_read','cardforge_apply',
      'cardforge_list_studies','cardforge_create_study','cardforge_switch_study'])
    for(const kind of ['reparent','delete','position','arrange','imageFile','imagePng','demoHtml','resize','narrowest','auto'])
      assert.ok(JSON.stringify(tools[1].inputSchema).includes('"'+kind+'"'))
    await tool('read',{},/授权/)
    await wait(idle+" && document.querySelector('#pages').dataset.done==='1111'")
    await click('.card[data-id="1110"]')
    await grant('Branch')
    await tool('list_studies',{},/授权/)
    const read=await tool('read')
    assert.equal(read.selectedId,'1110')
    assert.equal(read.scopeId,'1110')
    assert.equal(read.cards.length,3)
    assert.equal(read.cards[0].parentId,null)
    assert.equal(read.cards[1].source.page,1)
    assert.equal((await tool('read',{limit:1})).nextOffset,1)
    await tool('read',{branchId:'1200'},/授权分支/)
    const base={studyId:read.studyId,revision:read.revision,branchId:'1110',requestId:'one'}
    await tool('apply',{...base,operations:[{type:'edit',id:'1120',title:'不应写入'}]},/指定分支/)
    console.log('PASS MCP handshake, disabled by default, selected branch, paging and scope guard')
    const req={...base,operations:[
      {type:'create',key:'ratio',parentId:'1110',title:'从影子到比例',body:'树和标杆在同一时刻测量。'},
      {type:'create',key:'example',parentId:'@ratio',title:'计算树高',body:'$$H=L\\frac{h}{l}$$'}
    ]}
    const result=await tool('apply',req)
    assert.equal(result.created.length,2)
    const first=result.created[0].id
    const count="document.querySelectorAll('.card').length"
    await wait(idle+' && '+count+'===24')
    assert.ok((await tool('apply',req)).replayed)
    await tool('apply',{...req,requestId:'stale'},/变化/)
    const next=await tool('read')
    assert.equal(next.cards.find(c=>c.id===result.created[1].id).parentId,first)
    assert.ok(await run('!!document.querySelector(\'.card[data-id="'+result.created[1].id+'"] .katex\')'))
    await click('#fit')
    await shot('mcp-created')
    await click('#undoCard')
    await wait(count+'===22')
    await click('#redoCard')
    await wait(count+'===24')
    console.log('PASS MCP automatic layout, formula, retry, stale revision, undo and redo')
    const edit={...base,requestId:'edit',revision:(await tool('read')).revision,operations:[
      {type:'edit',id:first,body:'**同一时刻**，树和标杆的高度与影长之比相同。'}
    ]}
    for(const decision of ['Reject','Approve']){
      const response=tool('apply',edit,decision==='Reject'?/取消/:null)
      await wait("document.querySelector('#mcpReview').open")
      if(decision==='Approve')await shot('mcp-review')
      await click('#mcp'+decision)
      await response
      await wait(idle)
      const card=(await tool('read',{branchId:first})).cards[0]
      assert.equal(card.body,decision==='Approve'?edit.operations[0].body:req.operations[0].body)
      assert.equal(card.title,req.operations[0].title)
      if(decision==='Approve')await wait('document.querySelector(\'.card[data-id="'+first+'"] .noteText strong\')?.textContent==="同一时刻"')
    }
    const resize=(width,ids=['1110','1111'])=>[{type:'resize',ids,width}]
    const beforeWidth=await tool('read')
    const widthArgs={...base,revision:beforeWidth.revision,requestId:'check-width'}
    await tool('apply',{...widthArgs,operations:resize(380,['1110','1120'])},/指定分支/)
    await tool('apply',{...widthArgs,operations:resize(130)},/宽度/)
    const unchanged={...widthArgs,operations:resize('auto')}
    const noEdit=await tool('apply',unchanged)
    assert.ok(noEdit.unchanged&&noEdit.message.includes('无需修改'))
    assert.deepEqual(noEdit.updated,[])
    assert.ok((await tool('apply',unchanged)).replayed)
    assert.equal((await tool('read')).revision,beforeWidth.revision)
    assert.ok(await run(idle))
    await reviewed('1110','decline-width',resize(460),{decline:true,contains:'460 px'})
    await reviewed('1110','width',resize(460),{contains:'460 px',shotName:'mcp-width'})
    assert.equal((await tool('read')).cards.find(c=>c.id==='1111').width,460)
    const widest=await reviewed('1110','widest',resize('widest',['1110','1112']))
    assert.deepEqual(widest.updated,['1112'])
    assert.equal((await tool('read')).cards.find(c=>c.id==='1112').width,460)
    await click('#undoCard')
    await wait("!document.querySelector('.note[data-id=\"1112\"]').classList.contains('fixedWidth')")
    await click('#undoCard')
    await wait("!document.querySelector('.note[data-id=\"1110\"]').classList.contains('fixedWidth')")
    const single=await reviewed('1110','single',resize(517,['1111']),{contains:'517 px'})
    assert.deepEqual(single.updated,['1111'])
    const standard=await reviewed('1110','standard',resize('standard',['1110']),{contains:'360 px'})
    assert.equal(standard.width,360)
    const narrowest=await reviewed('1110','narrowest',resize('narrowest'),{contains:'517 px'})
    assert.equal(narrowest.width,360)
    assert.deepEqual(narrowest.updated,['1111'])
    const automatic=await reviewed('1110','auto',resize('auto'),{contains:'自动'})
    assert.equal(automatic.width,null)
    assert.deepEqual((await tool('read')).cards,beforeWidth.cards)
    await click('#undoCard')
    await wait("document.querySelectorAll('.note.fixedWidth').length===2")
    await click('#redoCard')
    await wait("!document.querySelector('.note.fixedWidth')")
    console.log('PASS MCP widths, single, standard, extrema, automatic, unchanged, replay, scope, undo/redo')
    const latest=(await tool('read')).revision
    await tool('apply',{...base,revision:latest,requestId:'guard-delete',operations:[{type:'delete',id:'1110'}]},/分支/)
    await tool('apply',{...base,revision:latest,requestId:'guard-parent',operations:[{type:'reparent',id:first,parentId:'1200'}]},/分支/)
    const rearrange=[{type:'reparent',id:first,parentId:'1110',index:0},{type:'reparent',id:'1111',parentId:first,index:1}]
    const changed=await reviewed('1110','reparent',rearrange,{shotName:'mcp-structure'})
    assert.deepEqual(changed.movedIds,[first,'1111'])
    const reordered=await tool('read')
    assert.equal(reordered.cards.find(c=>c.id===first).order,0)
    assert.equal(reordered.cards.find(c=>c.id==='1111').parentId,first)
    const del=[{type:'delete',id:first}]
    await reviewed('1110','decline-delete',del,{decline:true,removed:3,shotName:'mcp-delete'})
    assert.equal((await tool('read')).total,5)
    const deleted=await reviewed('1110','delete-branch',del,{removed:3})
    assert.deepEqual(new Set(deleted.deletedIds),new Set([first,result.created[1].id,'1111']))
    await wait(count+'===21')
    await click('#undoCard')
    await wait(count+'===24')
    assert.equal((await tool('read')).cards.find(c=>c.id==='1111').parentId,first)
    await click('#undoCard')
    await wait("document.querySelector('.note.active')?.dataset.id==="+JSON.stringify(first))
    assert.equal((await tool('read')).cards.find(c=>c.id==='1111').parentId,'1110')
    console.log('PASS MCP structural review, scope guards, reorder, delete count, reject, replay, and atomic undo')
    await click('#mcp')
    await click('#mcpStop')
    await wait("document.querySelector('#mcp').getAttribute('aria-pressed')==='false'")
    await tool('read',{},/授权/)
    await grant('Map')
    assert.equal((await tool('read')).total,24)
    await click('#newCard')
    await wait("!document.querySelector('#noteEditor').hidden")
    await tool('read',{},/正忙/)
    await click('#cancelNote')
    const root={...base,branchId:null,revision:(await tool('read')).revision,requestId:'new-root',
      operations:[{type:'create',key:'root',parentId:null,title:'独立主题'}]}
    assert.equal((await tool('apply',root)).created.length,1)
    await wait(idle+' && '+count+'===25')
    await click('#undoCard')
    await wait(count+'===24')
    const getFirst=async()=>(await tool('read')).cards.find(c=>c.id===first)
    await reviewed(null,'detach',[{type:'reparent',id:first,parentId:null,x:-456,y:250}])
    assert.equal((await getFirst()).isRoot,true)
    await reviewed(null,'position',[{type:'position',id:first,x:432,y:-210}])
    const moved=await getFirst()
    assert.deepEqual([moved.x,moved.y,moved.manual],[432,-210,true])
    await reviewed(null,'arrange',[{type:'arrange'}])
    assert.equal((await getFirst()).manual,false)
    await reviewed(null,'reattach',[{type:'reparent',id:first,parentId:'1110'}])
    assert.equal((await getFirst()).parentId,'1110')
    console.log('PASS MCP detach, position, arrange and attach to a different tree')
    await click('#lang')
    await click('[data-study="en"]')
    await wait(idle+" && document.querySelector('#pages').dataset.done==='2111'")
    await tool('read',{},/授权/)
    await click('#lang')
    await click('[data-study="zh"]')
    await wait(idle+' && '+count+'===24')
    await grant('Map')
    assert.equal((await tool('read',{branchId:first})).cards[0].body,edit.operations[0].body)
    await grant('Library')
    const list=()=>tool('list_studies')
    const initial=await list()
    assert.equal(initial.selectedId,read.studyId)
    assert.ok(initial.studies.every(s=>Object.keys(s).sort().join(',')==='id,missing,name,pdfCount'))
    async function manage(name,args,reject=false){
      const pending=tool(name,args,reject?/取消/:null).then(value=>({value}),error=>({error}))
      await wait("document.querySelector('#mcpReview').open")
      if(name==='create_study'&&!reject)await shot('mcp-create-study')
      await click(reject?'#mcpReject':'#mcpApprove')
      const {value,error}=await pending
      if(error)throw error
      await wait(idle+(reject?'':" && document.querySelector('#cards').dataset.ready==="+JSON.stringify(value.studyId)))
      return value
    }
    const createStudy={name:'声波实验笔记',requestId:'create-study'}
    await manage('create_study',{...createStudy,requestId:'decline-study'},true)
    assert.deepEqual(await list(),initial)
    const createdStudy=await manage('create_study',createStudy)
    assert.equal(createdStudy.name,createStudy.name)
    assert.notEqual(createdStudy.studyId,initial.selectedId)
    assert.equal((await tool('read')).total,0)
    const empty=await tool('read')
    await tool('create_study',{name:'../invalid',requestId:'bad-name'},/名称/)
    await tool('switch_study',{studyId:'missing-study',requestId:'wrong-study'},/目标学习集/)
    await tool('apply',{...base,requestId:'wrong-map',operations:del},/授权学习集/)
    const starter=await tool('apply',{studyId:empty.studyId,revision:empty.revision,branchId:null,
      requestId:'first-card',operations:[{type:'create',key:'topic',parentId:null,title:'振幅与频率'}]})
    await wait(idle+' && '+count+'===1')
    assert.equal((await tool('read')).cards[0].id,starter.created[0].id)
    // Keep the source outside the study, then prove the copied images survive without it.
    const folder=await run('window.library.state().then(s=>s.current.folder)')
    assert.ok(folder.startsWith(profile+path.sep))
    const files=()=>fs.readdirSync(path.join(folder,'图片')).filter(name=>/\.png$/i.test(name)).sort()
    const imageFile=path.join(profile,'声波样本.png')
    const imagePng=await run(`(()=>{
      const c=document.createElement('canvas');c.width=120;c.height=60
      const g=c.getContext('2d');g.fillStyle='#4784df';g.fillRect(5,15,110,30)
      return c.toDataURL().split(',')[1]
    })()`)
    fs.writeFileSync(imageFile,Buffer.from(imagePng,'base64'),{flag:'wx'})
    const demoHtml='<input type="range" oninput="out.value=value"><output id="out">50</output>'
    const branch=starter.created[0].id
    const media=[
      {type:'create',key:'lab',parentId:branch,title:'小实验'},
      {type:'create',key:'local',parentId:'@lab',title:'样本',imageFile},
      {type:'create',key:'inline',parentId:'@lab',imagePng},
      {type:'create',key:'demo',parentId:'@lab',title:'调节振幅',demoHtml}
    ]
    await reviewed(branch,'media',media,{contains:imageFile,decline:true})
    assert.deepEqual(files(),[])
    assert.equal((await tool('read')).total,1)
    const batch=await reviewed(branch,'media',media,{contains:imageFile})
    assert.equal(batch.created.length,4)
    const names=files()
    assert.equal(names.length,2)
    fs.unlinkSync(imageFile)
    async function verifyMedia(code){
      await wait(idle+' && '+count+'===5 && document.querySelectorAll(".imageNote img").length===2 && '+
        '[...document.querySelectorAll(".imageNote img")].every(img=>img.naturalWidth===120&&img.naturalHeight===60)')
      assert.ok(await run("!!document.querySelector('.card.demoNote') && !document.querySelector('.card.demoNote iframe')"))
      const {cards}=await tool('read',{branchId:batch.created[0].id})
      assert.equal(cards.length,4)
      assert.ok(cards.slice(1).every(c=>c.parentId===cards[0].id))
      assert.deepEqual(cards.filter(c=>c.image).map(c=>c.image),Array(2).fill({width:120,height:60}))
      assert.equal(cards.find(c=>c.id===batch.created[3].id).demoHtml,code)
      assert.ok(!JSON.stringify(cards).includes('声波样本.png'))
      assert.deepEqual(files(),names)
    }
    await verifyMedia(demoHtml)
    await click('#undoCard')
    await wait(count+'===1')
    assert.deepEqual(files(),names)
    await click('#redoCard')
    await verifyMedia(demoHtml)
    await click('.demoRun')
    await wait("document.querySelector('.demoStatus').textContent==='运行中'")
    // A nested demo navigation must not revoke the authorized main window.
    assert.equal((await tool('read')).total,5)
    const revised=demoHtml.replace('50','25')
    await reviewed(branch,'edit-demo',[{type:'edit',id:batch.created[3].id,demoHtml:revised}],{contains:revised})
    await verifyMedia(revised)
    assert.ok((await tool('create_study',createStudy)).replayed)
    const added=await list()
    assert.equal(added.selectedId,createdStudy.studyId)
    assert.equal(added.studies.length,initial.studies.length+1)
    assert.deepEqual(added.studies.find(s=>s.id===createdStudy.studyId),
      {id:createdStudy.studyId,name:createStudy.name,pdfCount:0,missing:false})
    const back={studyId:initial.selectedId,requestId:'return-study'}
    assert.equal((await manage('switch_study',back)).studyId,initial.selectedId)
    assert.ok((await tool('switch_study',back)).replayed)
    assert.equal((await list()).selectedId,initial.selectedId)
    assert.equal((await tool('read',{branchId:first})).cards[0].body,edit.operations[0].body)
    await manage('switch_study',{studyId:empty.studyId,requestId:'verify-new-study'})
    assert.equal((await tool('read')).cards[0].title,'振幅与频率')
    await verifyMedia(revised)
    console.log('PASS MCP file and inline images, demo source, review, replay, undo, redo and reopen')
    {
      const id=batch.created[1].id,targetId=batch.created[3].id
      await reviewed(branch,'tag-sample',[{type:'edit',id,tags:['波形','Lab']}],{contains:'波形'})
      const sample=async()=>{
        const result=await tool('read',{branchId:branch,query:'样本',tag:'#lab'})
        assert.equal(result.total,1)
        assert.equal(result.cards[0].id,id)
        return result.cards[0]
      }
      assert.deepEqual((await sample()).tags,['波形','Lab'])
      assert.equal((await tool('read',{query:'振幅',tag:'波形'})).total,0)
      for(const [bidirectional,label] of [[false,'查看演示'],[true,'对照样本']]){
        await reviewed(branch,'link-'+bidirectional,[{type:'link',id,targetId,label,bidirectional}],{contains:label})
        assert.deepEqual((await sample()).links,[{targetId,label,bidirectional}])
        assert.equal((await tool('read',{branchId:id})).cards[0].links,undefined)
      }
      await reviewed(branch,'unlink-sample',[{type:'unlink',id,targetId}],{contains:'对照样本'})
      assert.equal((await sample()).links,undefined)
      assert.equal((await tool('read')).total,5)
      console.log('PASS MCP tags, query, link direction, annotation, subtree privacy and unlink')
    }
    await click('#lang')
    await click('[data-study="zh"]')
    await wait(idle+' && '+count+'===24')
    await tool('list_studies',{},/授权/)
    console.log('PASS MCP study catalog, denied scope, reject, create, empty read, switch and replay')
    console.log('PASS MCP end-to-end, reject, approve, revoke, switch and reopen')
  }finally{
    client.stdin.end()
    client.kill()
  }
  win.close()
}
