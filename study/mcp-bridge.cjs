// Keep the database in Electron. A short-lived capability belongs to one open
// study and is invalidated on revoke, renderer reload, or a change of study.
const fs=require('node:fs')
const path=require('node:path')
const net=require('node:net')
const {imageRequest,writeImages}=require('./mcp-images.cjs')
const {normalizeTags}=require('./card-meta.cjs')
const {randomUUID,createHash}=require('node:crypto')
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const validId=id=>typeof id==='string'&&id.length>0&&id.length<=160&&!id.includes('\0')
function check(ok,msg='请求参数无效'){if(!ok)throw Error(msg)}
function shape(data,keys){
  check(data&&typeof data==='object'&&!Array.isArray(data)&&Object.keys(data).every(k=>keys.includes(k)))
}
function subtree(cards,root){
  if(root===null)return cards
  const found=new Set()
  const rows=cards.filter(c=>{
    if(c.id!==root&&!found.has(c.parent))return false
    found.add(c.id)
    return true
  })
  check(found.has(root),'卡片不存在或不在授权分支中，请重新读取')
  return rows
}
function validateBatch(args,cards,scope){
  shape(args,['studyId','revision','branchId','operations','requestId'])
  const {operations,branchId}=args
  check(validId(args.requestId)&&validId(args.revision)&&validId(args.studyId))
  check(validId(branchId)||(branchId===null&&scope===null),'请指定授权范围内的分支')
  check(Array.isArray(operations)&&operations.length&&operations.length<=50,'每批支持 1 到 50 项')
  const members=subtree(cards,branchId)
  if(operations.some(op=>op?.type==='resize')){
    check(operations.length===1,'调整卡片宽度请单独提交')
    const op=operations[0]
    shape(op,['type','ids','width'])
    const {ids,width}=op
    check(Array.isArray(ids)&&ids.length>0&&ids.length<=50&&ids.every(validId)&&new Set(ids).size===ids.length,'请选择 1 到 50 张不同的卡片')
    const map=new Map(members.map(c=>[c.id,c]))
    const rows=ids.map(id=>{
      const c=map.get(id)
      check(c,'只能调整指定分支内的卡片')
      return {id,label:c.title||c.body.slice(0,40)||id,width:c.width??null,demo:!!c.demoHtml}
    })
    const min=rows.some(c=>c.demo)?320:140
    check(['widest','standard','narrowest','auto'].includes(width)||Number.isInteger(width)&&width>=min&&width<=1200,'宽度应为 '+min+' 至 1200 的整数或受支持的模式')
    return {resize:{rows,width,min}}
  }
  if(operations.some(op=>['link','unlink'].includes(op?.type)))
    return validateLinks(operations,branchId,members)
  const structural=operations.some(op=>['reparent','position','delete','arrange'].includes(op?.type))
  if(structural)return validateStructure(operations,branchId,members)
  const targets=new Map((branchId===null?[]:members).map(c=>[c.id,c]))
  const edits=[],keys=new Set(),pictures=[],commands=[]
  for(let op of operations){
    const create=op?.type==='create'
    shape(op,['type','title','body','color','demoHtml','tags',...(create?['key','parentId','imageFile','imagePng']:['id'])])
    if('tags' in op)op={...op,tags:normalizeTags(op.tags)}
    if('title' in op)check(typeof op.title==='string'&&[...op.title].length<=250&&!op.title.includes('\0'),'标题最多 250 字')
    if('body' in op)check(typeof op.body==='string'&&op.body.length<=32000&&!op.body.includes('\0'),'每张卡片正文最多 32000 个字符')
    if('demoHtml' in op)check(typeof op.demoHtml==='string'&&op.demoHtml.length<=120000&&!op.demoHtml.includes('\0')&&
      (op.demoHtml.trim()||!create&&op.demoHtml===''),'演示需要 1 至 120000 个字符，编辑时可传空字符串移除演示')
    if('color' in op)check(Number.isInteger(op.color)&&op.color>=0&&op.color<=5)
    if(create){
      check(typeof op.key==='string'&&/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(op.key)&&!keys.has('@'+op.key),'新卡 key 无效或重复')
      check(branchId===null&&keys.size===0?op.parentId===null:targets.has(op.parentId)||keys.has(op.parentId),'父卡片不在指定分支中')
      keys.add('@'+op.key)
      if('imageFile' in op||'imagePng' in op){
        check(!op.demoHtml,'图片和演示需要分成两张卡片')
        check(pictures.length<8,'每批最多添加 8 张图片')
        pictures.push(imageRequest(op))
      }
    }else{
      check(op.type==='edit'&&targets.has(op.id),'只能修改指定分支内的卡片')
      const old=targets.get(op.id)
      check(!old.image||!op.demoHtml,'图片卡不能同时添加演示')
      const fields=['title','body','color','demoHtml'].filter(k=>k in op&&op[k]!== (old[k]??''))
      if(op.tags&&JSON.stringify(op.tags)!==JSON.stringify(old.tags??[]))fields.push('tags')
      check(fields.length,'没有需要修改的内容')
      edits.push({label:old.title||old.id,fields:fields.map(k=>[k,old[k]??'',op[k]])})
    }
    const {imageFile,imagePng,...command}=op
    commands.push(command)
  }
  return {edits,pictures,commands}
}
function validateLinks(operations,branchId,members){
  const cards=new Map(members.map(c=>[c.id,c])),pairs=new Set()
  const title=c=>c.title.trim()||c.body.trim().slice(0,50)||c.id
  const desc=l=>l?(l.bidirectional?'双向':'单向')+' · '+(l.label||'无标注'):'无链接'
  const edits=operations.map(op=>{
    check(['link','unlink'].includes(op?.type),'链接操作请单独提交')
    const add=op.type==='link'
    shape(op,['type','id','targetId',...(add?['label','bidirectional']:[])])
    const from=cards.get(op.id),to=cards.get(op.targetId)
    check(from&&to&&from!==to,'链接两端必须为指定分支内的不同卡片')
    const key=JSON.stringify([from.id,to.id].sort())
    check(!pairs.has(key),'每对卡片只能修改一次链接')
    pairs.add(key)
    const old=from.links?.find(l=>l.targetId===to.id)
    check(!to.links?.some(l=>l.targetId===from.id),'已有反向链接，请按原始起点和终点操作')
    if(add)check(typeof op.bidirectional==='boolean'&&typeof op.label==='string'&&
      [...op.label].length<=80&&!/[\0\r\n]/.test(op.label),'需要双向标志和最多 80 字的单行标注')
    else check(old,'未找到该链接')
    return {label:title(from)+' → '+title(to),fields:[['link',desc(old),desc(add&&op)]]}
  })
  return {edits,options:{whole:branchId===null}}
}
function validateStructure(operations,branchId,members){
  const whole=branchId===null
  const targets=new Map(members.map(c=>[c.id,c]))
  const coord=v=>Number.isFinite(v)&&Math.abs(v)<=1e9
  for(const op of operations){
    if(op?.type==='arrange'){
      shape(op,['type'])
      check(whole&&operations.length===1,'自动整理需整图授权并单独提交，branchId 请传 null')
      continue
    }
    check(['reparent','position','delete'].includes(op?.type),'结构操作不能和新建或编辑混用')
    check(validId(op.id)&&targets.has(op.id)&&op.id!==branchId,'只能调整指定分支内的下级卡片，不能操作分支本身')
    if(op.type==='delete')shape(op,['type','id'])
    if(op.type==='position'){
      shape(op,['type','id','x','y'])
      check(whole&&coord(op.x)&&coord(op.y),'移动独立卡需要整图授权、branchId 为 null 和有效坐标')
    }
    if(op.type==='reparent'){
      shape(op,['type','id','parentId','index','x','y'])
      check(!('index' in op)||(Number.isSafeInteger(op.index)&&op.index>=0),'index 应为从 0 开始的整数')
      if(op.parentId===null){
        check(whole,'脱离分支需要整图授权，branchId 请传 null')
        if('x' in op||'y' in op)check(coord(op.x)&&coord(op.y),'请同时提供有效的 x 和 y')
      }else{
        check(validId(op.parentId)&&targets.has(op.parentId),'父卡片不在指定分支内')
        check(!('x' in op||'y' in op),'子卡片按顺序自动排列，请省略坐标')
      }
    }
  }
  return {targets,options:{whole}}
}
function describeStructure(steps,targets){
  function label(id){
    const card=targets.get(id)
    check(card,'卡片不在指定分支中')
    return card.title.trim()||card.body.trim().slice(0,60)||(card.image?'图片卡':card.demoHtml?'演示卡':id)
  }
  const placement=p=>p&&p.parentId!==null?{...p,parentLabel:label(p.parentId)}:p
  return steps.map(step=>{
    if(step.type==='arrange')return {type:step.type,count:step.movedIds.length}
    const row={type:step.type,id:step.id,label:label(step.id),before:placement(step.before)}
    if(step.type==='delete')return {...row,count:step.deletedIds.length}
    return {...row,after:placement(step.after)}
  })
}
function session(db,scopeId){
  const id=db.id, file=db.active(id), seen=new Map()
  let epoch=randomUUID()
  function snapshot(){
    check(db.file===file&&db.id===id,'学习集已切换，请重新授权')
    const cards=subtree(db.cards(id).cards,scopeId)
    return {cards,revision:digest([epoch,cards])}
  }
  snapshot()
  return {file,scopeId,prepare(name,args){
    const {cards,revision}=snapshot()
    if(name==='cardforge_read'){
      shape(args,['branchId','offset','limit','query','tag'])
      const {branchId=scopeId,offset=0,limit=80}=args
      check(!('branchId' in args)||validId(branchId))
      check(Number.isSafeInteger(offset)&&offset>=0&&Number.isInteger(limit)&&limit>=1&&limit<=200)
      const input=args.query??''
      check(typeof input==='string'&&input.length<=256&&!input.includes('\0'))
      const query=input.trim().toLowerCase()
      const tag='tag' in args?normalizeTags([args.tag])[0]?.toLowerCase():null
      check(!('tag' in args)||tag,'请提供有效标签')
      const members=subtree(cards,branchId)
      const ids=new Set(members.map(c=>c.id))
      const rows=members.filter(c=>(!tag||c.tags?.some(t=>t.toLowerCase()===tag))&&
        (!query||[c.title,c.body,...c.tags??[]].some(s=>s.toLowerCase().includes(query))))
      const sources=new Map(file.sources.map(s=>[String(s.id),s]))
      const data=[]
      let length=0
      for(const c of rows.slice(offset,offset+limit)){
        const links=c.links?.filter(l=>ids.has(l.targetId))
        const size=c.body.length+(c.demoHtml?.length??0)+(links?.length?JSON.stringify(links).length:0)
        if(length&&length+size>120000)break
        check(c.body.length<=300000,'当前卡片正文过长，请在应用中拆分后读取')
        length+=size+1
        const source=c.source??sources.get(c.id)
        data.push({id:c.id,parentId:c.id===branchId?null:c.parent,order:c.order,isRoot:c.parent===null,title:c.title,body:c.body,color:c.color,
          ...(c.parent===null?{x:c.x,y:c.y,manual:!!c.layer}:{}),...(c.image?{image:{width:c.image.width,height:c.image.height}}:{}),
          ...(c.demoHtml?{demoHtml:c.demoHtml}:{}),...(c.width?{width:c.width}:{}),
          ...(c.tags?.length?{tags:c.tags}:{}),...(links?.length?{links}:{}),
          ...(source?{source:{document:source.doc,page:source.rects[0][0]}}:{})})
      }
      return {commit(selected){
        check(snapshot().revision===revision,'脑图已变化，请重新读取')
        return {result:{studyId:id,studyName:file.study(file.internal).name,scopeId,branchId,revision,
          selectedId:ids.has(selected)?selected:null,total:rows.length,
          nextOffset:offset+data.length<rows.length?offset+data.length:null,cards:data}}
      }}
    }
    check(name==='cardforge_apply'&&args?.studyId===id,'请先读取当前已授权学习集')
    const hash=digest(args), cached=seen.get(args.requestId)
    if(cached){
      check(cached.hash===hash,'requestId 已用于另一批操作')
      return {cached:{...cached.result,replayed:true}}
    }
    const stale='脑图已变化或授权已更新，请先重新读取再决定是否修改'
    check(args.revision===revision,stale)
    const {edits,targets,options,resize,pictures=[],commands=args.operations}=validateBatch(args,cards,scopeId)
    const images=pictures.filter(p=>p.file)
    const study=file.study(file.internal).name
    let review
    if(resize)review={study,resize}
    else if(targets){
      // Reuse the transaction planner so later moves/deletes reflect earlier
      // steps in this batch, including the actual descendant count.
      const steps=file.notes.previewStructure(file.internal,args.branchId,args.operations,options)
      review={study,structure:describeStructure(steps,targets)}
    }else if(edits.length||images.length)review={study,edits,additions:commands.length-edits.length,...(images.length?{images}:{})}
    return {write:true,review,
      commit(selected,measured,unchanged=false){
        check(snapshot().revision===revision,stale)
        const batch=opts=>file.notes.batch(file.internal,args.branchId,commands,opts)
        let state,resolvedWidth
        if(resize){
          const {rows,width,min}=resize
          const value=width==='auto'?null:width==='standard'?360:typeof width==='number'?width:measured
          check(width==='auto'||Number.isInteger(value)&&value>=min&&value<=1200,'请等待画布测量后重试')
          const updated=rows.filter(r=>r.width!==value).map(r=>r.id)
          // The UI can acknowledge an already satisfied request without a
          // confirmation. Never let that path write or create a history item.
          check(!unchanged||!updated.length,stale)
          resolvedWidth=value
          if(updated.length){
            state=file.notes.command(file.internal,{type:'widthSelection',ids:rows.map(r=>r.id),width:value})
            Object.assign(state,{updated,created:[]})
          }
        }else state=pictures.length?writeImages(file,pictures,meta=>batch({images:meta})):batch(options)
        if(state)epoch=randomUUID()
        const result={studyId:id,requestId:args.requestId,created:state?.created??[],updated:state?.updated??[]}
        if(resize)result.width=resolvedWidth
        if(!state)Object.assign(result,{unchanged:true,message:'所选卡片已是目标宽度，无需修改'})
        if(targets)Object.assign(result,{movedIds:state.movedIds,deletedIds:state.deletedIds})
        seen.set(args.requestId,{hash,result})
        if(seen.size>128)seen.delete(seen.keys().next().value)
        return {result,state}
      }}
  }}
}

// Catalog consent is distinct from access to one map. Only an approved
// transition advances this session. A manual switch still invalidates it.
function libraryAccess(db){
  const seen=new Map()
  let file=db.file, map=file?session(db,null):null
  const catalog=()=>db.catalog()
  return {get file(){return file},prepare(name,args){
    check(file===db.file,'学习集已变化，请重新授权')
    if(name==='cardforge_read'||name==='cardforge_apply'){
      check(map,'请先新建或切换学习集')
      return map.prepare(name,args)
    }
    if(name==='cardforge_list_studies'){
      shape(args,[])
      return {commit:()=>({result:{selectedId:db.id||null,studies:catalog().map(
        ({id,name,count,missing})=>({id,name,pdfCount:count,missing}))}})}
    }
    const create=name==='cardforge_create_study'
    check(create||name==='cardforge_switch_study')
    shape(args,['requestId',create?'name':'studyId'])
    check(validId(args.requestId))
    const hash=digest([name,args.studyId,args.name])
    const previous=seen.get(args.requestId)
    if(previous){
      check(hash===previous.hash,'requestId 已用于另一项操作')
      return {cached:{...previous.result,replayed:true,selectedId:db.id}}
    }
    if(create)check(typeof args.name==='string'&&args.name.trim()&&args.name.length<=80&&
      !/[<>:"/\\|?*\x00-\x1f]/.test(args.name)&&!args.name.trim().endsWith('.'),'请提供有效学习集名称，不能指定文件路径')
    else check(validId(args.studyId))
    function target(){
      if(create)return {name:args.name.trim(),folder:db.defaultRoot}
      const row=catalog().find(r=>r.id===args.studyId)
      check(row&&!row.missing,'目标学习集未登记、已移除或文件夹不可用')
      return {name:row.name,folder:row.folder}
    }
    const dest=target()
    return {write:true,review:{library:{create,...dest}},commit(){
      check(file===db.file&&digest(target())===digest(dest),'学习集已变化，请重新查看列表')
      try{
        if(create)db.create(dest.name)
        else if(args.studyId!==db.id)db.select(args.studyId)
        const state=db.state()
        file=db.file
        map=session(db,null)
        const result={studyId:db.id,name:state.current.name}
        seen.set(args.requestId,{hash,result})
        if(seen.size>128)seen.delete(seen.keys().next().value)
        return {result,state}
      }catch{throw Error('学习集操作失败，请检查名称、存储目录和学习集列表')}
    }}
  }}
}

function bridge(win,db,home){
  const ticket=path.join(home,'mcp-session')
  let active,pending
  function cancel(message){
    if(!pending)return
    const {nonce,finish}=pending
    finish({error:message})
    if(!win.isDestroyed()){
      win.flashFrame(false)
      win.webContents.send('mcp:cancel',nonce)
    }
  }
  function stop(){
    if(!active)return
    cancel('MCP 授权已关闭')
    const {server,secret,sockets}=active
    active=null
    try{if(fs.readFileSync(ticket,'utf8')===secret)fs.unlinkSync(ticket)}catch{}
    for(const socket of sockets)socket.destroy()
    server.close()
    if(!win.isDestroyed())win.webContents.send('mcp:off')
  }
  function handle(conn,socket,input){
    const reply=out=>{if(!socket.destroyed)socket.end(JSON.stringify(out)+'\n')}
    try{
      const {name,args,secret}=JSON.parse(input)
      check(conn===active&&secret===conn.secret,'授权无效')
      check(!pending,'另一项操作尚未完成，请稍后再试')
      check(conn.library||name==='cardforge_read'||name==='cardforge_apply','请在 MCP 中授权「管理学习集」')
      const task=conn.access.prepare(name,args)
      if(task.cached)return reply({result:task.cached})
      const nonce=randomUUID()
      const timer=setTimeout(()=>cancel(pending?.committed?'学习集已切换，等待窗口加载超时，请重新查看列表':'等待确认超时，未写入'),task.review?45000:6000)
      pending={nonce,task,finish(out){
        clearTimeout(timer)
        pending=null
        reply(out)
      }}
      socket.on('close',()=>{if(pending?.nonce===nonce)cancel('客户端断开')})
      win.webContents.send('mcp:ask',{nonce,write:!!task.write,review:task.review})
      if(task.review)win.flashFrame(true)
    }catch(e){reply({error:e.message})}
  }
  function accept(conn,socket){
    conn.sockets.add(socket)
    socket.on('close',()=>conn.sockets.delete(socket))
    socket.on('error',()=>socket.destroy())
    socket.setTimeout(50000,()=>socket.destroy())
    socket.setEncoding('utf8')
    let input='',received=false
    socket.on('data',chunk=>{
      if(received)return socket.destroy()
      input+=chunk
      if(input.length>540000)return socket.destroy()
      if(input.includes('\n')){
        received=true
        handle(conn,socket,input)
      }
    })
  }
  async function grant(studyId,scopeId){
    stop()
    if(scopeId===false)return false
    const library=scopeId===true
    if(library)check(studyId===db.id,'当前学习集已变化')
    else db.active(studyId)
    check(library||scopeId===null||validId(scopeId))
    const access=library?libraryAccess(db):session(db,scopeId)
    const token=randomUUID()
    const conn={access,library,secret:token+':'+randomUUID(),sockets:new Set()}
    const server=conn.server=net.createServer(socket=>accept(conn,socket))
    active=conn
    try{
      await new Promise((resolve,reject)=>{
        server.once('error',reject)
        server.listen('\\\\.\\pipe\\cardforge-'+token,resolve)
      })
      check(active===conn&&db.file===access.file,'学习集已变化')
      const tmp=ticket+'.'+token
      fs.writeFileSync(tmp,conn.secret,{flag:'wx',mode:0o600})
      fs.renameSync(tmp,ticket)
      return true
    }catch(e){if(active===conn)stop();throw e}
  }
  function respond(nonce,accepted,selected,measured){
    check(pending&&pending.nonce===nonce,'请求已过期')
    const {task,finish}=pending
    if(pending.committed){
      finish(accepted===true?{result:pending.committed}:{error:'已切换但界面未完成加载，请重新检查列表'})
      return null
    }
    if(task.review)win.flashFrame(false)
    try{
      const unchanged=accepted==='unchanged'&&!!task.review?.resize
      check(accepted===true||unchanged,accepted==='busy'?'窗口正忙或有未保存编辑，请完成后重试':'用户取消操作，未写入')
      const {result,state}=task.commit(selected,measured,unchanged)
      if(task.review?.library){
        pending.committed=result
        return state
      }
      finish({result})
      return state??null
    }catch(e){finish({error:e.message});return null}
  }
  win.webContents.on('did-start-navigation',event=>{if(event.isMainFrame)stop()})
  win.on('closed',stop)
  return {grant,respond,sync(){if(active&&db.file!==active.access.file)stop()}}
}
module.exports={bridge,session,libraryAccess}
