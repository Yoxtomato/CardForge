import {groupWidths} from './card-width.mjs'
const $=id=>document.getElementById(id)
const label=card=>card?.title?.trim()||card?.body?.trim().slice(0,50)||(card?.demoHtml?'演示卡':'图片卡')
const colors=['浅黄','天蓝','薄荷','杏橙','浅粉','淡紫']
function describePlace(p){
  const number='第 '+(p.index+1)+' 张'
  if(p.parentId!==null)return '「'+p.parentLabel+'」的子卡 · '+number
  return '独立卡 · '+number+' · 画布坐标 ('+p.x+', '+p.y+')'
}
function describeStep(step){
  if(step.type==='arrange')return '自动整理整个脑图'
  if(step.type==='delete')return '删除分支'
  if(step.type==='position')return '移动独立卡'
  if(step.before.parentId===step.after.parentId)return '调整同级顺序'
  return step.after.parentId===null?'移为独立卡':'更改上级'
}
function showStructure(diff,steps){
  function line(tag,text,cls=''){
    const el=document.createElement(tag)
    el.className=cls
    el.textContent=text
    diff.append(el)
  }
  for(const [index,step] of steps.entries()){
    line('h3',(index+1)+'. '+describeStep(step)+(step.label?' · '+step.label:''))
    if(step.type==='arrange'){
      line('div','重新排列 '+step.count+' 张独立卡及其分支，清除原有的手动定位。','next')
    }else if(step.type==='delete'){
      if(step.before)line('div',describePlace(step.before),'place')
      const extra=step.count>1?'，包括 '+(step.count-1)+' 张下级卡片':''
      line('div','删除 '+step.count+' 张卡片'+extra,'remove')
    }else{
      line('div','原位置  '+describePlace(step.before),'place')
      line('div','新位置  '+describePlace(step.after),'next')
    }
  }
}
export function setupMcp({notes,current,busy,notify,transact}){
  const api=window.library, modal=$('mcpAccess'), review=$('mcpReview')
  let scope='',target,job
  function status(text){
    scope=text
    $('mcp').setAttribute('aria-pressed',String(!!scope))
    $('mcp').title=scope?'AI 已授权 · '+scope:'连接本机 AI'
    $('mcpInfo').classList.toggle('on',!!scope)
    $('mcpInfo').textContent=scope?'已授权 · '+scope:'当前未授权'
    $('mcpStop').hidden=!scope
  }
  $('mcp').onclick=()=>{
    if(busy()||notes.busy())return notify('请先完成当前操作')
    target=notes.focus()
    $('mcpBranch').disabled=!target
    $('mcpChoice').textContent=target?label(target):'请先单击一张卡片'
    $('mcpMap').disabled=!current()
    $('mcpStudy').textContent=current()?.name||'请先打开学习集'
    status(scope)
    modal.showModal()
  }
  $('mcpDismiss').onclick=()=>modal.close()
  const grant=async(id,text)=>{
    modal.close()
    try{
      const active=await api.mcpGrant(current()?.id??'',id)
      status(active?text:'')
      notify(active?'已授权 · '+text:'MCP 授权已关闭')
    }catch(e){status('');notify(e.message)}
  }
  $('mcpBranch').onclick=()=>{if(target)grant(target.id,'分支「'+label(target)+'」')}
  $('mcpMap').onclick=()=>grant(null,'整个脑图「'+current().name+'」')
  $('mcpLibrary').onclick=()=>grant(true,'管理学习集与当前整图')
  $('mcpStop').onclick=()=>grant(false,'')
  function preview({study,edits=[],additions,structure,library,resize,images=[]}){
    const removed=structure?.reduce((n,s)=>s.type==='delete'?n+s.count:n,0)??0
    const summary=resize
      ? resize.mode+' · 调整 '+edits.length+' / '+resize.rows.length+' 张卡片'
      : structure
      ? structure.length+' 项结构调整'+(removed?'，共删除 '+removed+' 张卡片':'')
      : edits[0]?.fields[0][0]==='link'?'调整 '+edits.length+' 条卡片链接':'修改 '+edits.length+' 张，新增 '+additions+' 张'
    $('mcpReviewTitle').textContent=resize?'确认 AI 调整卡片宽度':removed?'确认 AI 删除卡片':structure?'确认 AI 调整脑图':'确认 AI 修改'
    $('mcpSummary').textContent=study+' · '+summary+' · 45 秒内确认'
    $('mcpApprove').className=removed?'danger':'primary'
    $('mcpApprove').textContent=removed?'确认删除 '+removed+' 张':'应用整批修改'
    const diff=$('mcpDiff')
    diff.replaceChildren()
    if(library){
      const {create,name,folder}=library
      $('mcpReviewTitle').textContent=create?'新建并切换学习集':'切换学习集'
      $('mcpSummary').textContent='确认后，AI 可以读写目标学习集的整个脑图。45 秒内确认。'
      const heading=document.createElement('h3'),location=document.createElement('div')
      heading.textContent=name
      location.className='place'
      location.textContent=(create?'默认存储位置  ':'学习集文件夹  ')+folder
      diff.append(heading,location)
      $('mcpApprove').textContent=create?'新建并切换':'确认切换'
    }
    if(structure)showStructure(diff,structure)
    if(images.length){
      $('mcpReviewTitle').textContent='确认导入本机图片'
      $('mcpApprove').textContent='导入并应用整批修改'
      const hint=document.createElement('div')
      hint.textContent='将读取以下文件，转换成 PNG 保存至学习集。AI 只能读到图片尺寸。'
      diff.append(hint)
      for(const {key,title,file} of images){
        const label=document.createElement('h3'),path=document.createElement('div')
        label.textContent=title||key
        path.textContent=file
        path.className='place'
        diff.append(label,path)
      }
    }
    for(const {label,fields} of edits){
      const title=document.createElement('h3')
      title.textContent=label
      diff.append(title)
      for(const [field,before,after] of fields){
        if(field==='width'){
          const line=document.createElement('div')
          line.className='place'
          line.textContent=before+'   →   '+after
          diff.append(line)
          continue
        }
        for(const [old,value] of [[true,before],[false,after]]){
          const el=document.createElement('div')
          const name={title:'标题',body:'正文',color:'颜色',demoHtml:'演示源码',tags:'标签',link:'链接'}[field]
          el.className=old?'old':'next'
          el.textContent=name+(old?'原内容  ':'新内容  ')+((Array.isArray(value)?value.join('、'):field==='color'?colors[value]:value)||'（空）')
          diff.append(el)
        }
      }
    }
    review.showModal()
    diff.scrollTop=0
  }
  async function respond(request,ok){
    if(job===request)job=null
    if(ok===true&&request.review?.library){
      let sent=false
      const loaded=await transact(async()=>{
        sent=true
        return api.mcpRespond(request.nonce,true,null)
      })
      try{await api.mcpRespond(request.nonce,sent?loaded:'busy',null)}catch{ /* expired or rejected */ }
      if(loaded)notify('已打开「'+current().name+'」')
      return
    }
    const lock=ok===true&&request.write
    if(lock)document.body.inert=true
    try{
      const state=await api.mcpRespond(request.nonce,ok,notes.focus()?.id??null,request.measured)
      if(!state)return
      await notes.refreshBatch(state)
      const created=new Set(state.created?.map(c=>c.id))
      if(state.cards.some(c=>c.image&&created.has(c.id)))window.dispatchEvent(new Event('study-image-saved'))
      const changes=[['新增',state.created],['修改',state.updated],['调整',state.movedIds],['删除',state.deletedIds]]
      const summary=changes.filter(([,items])=>items?.length).map(([verb,items])=>verb+' '+items.length+' 张')
      notify('AI 已'+(summary.join('，')||'整理脑图')+'，可整批撤销')
    }catch(e){notify(e.message)}
    finally{if(lock)document.body.inert=false}
  }
  function decide(accept){
    if(!job)return
    review.close()
    respond(job,accept)
  }
  $('mcpApprove').onclick=()=>decide(true)
  $('mcpReject').onclick=()=>decide(false)
  review.oncancel=e=>{e.preventDefault();decide(false)}
  api.onMcp((event,data)=>{
    if(event==='off'){status('');return}
    if(event==='cancel'){
      if(job?.nonce===data){job=null;review.close();notify('AI 请求已取消或超时')}
      return
    }
    if(!scope||busy()||notes.busy()||document.body.inert||document.querySelector('dialog[open]'))
      return respond(data,'busy')
    if(data.review?.resize){
      const {width,rows}=data.review.resize
      const cards=rows.map(r=>({w:notes.measuredWidth(r.id),demoHtml:r.demo}))
      if(cards.some(c=>!Number.isFinite(c.w)))return respond(data,'busy')
      const sizes=groupWidths(cards)
      const value=data.measured=typeof width==='number'?width:
        {auto:null,standard:sizes.widthDefault,widest:sizes.widthWidest,narrowest:sizes.widthNarrowest}[width]
      data.review.resize.mode={auto:'恢复自动',standard:'标准宽度',widest:'按最宽',narrowest:'按最窄'}[width]||'指定宽度'
      data.review.edits=rows.flatMap((r,i)=>r.width===value?[]:[{label:r.label,fields:[['width',
        r.width==null?'自动（'+Math.round(cards[i].w)+' px）':r.width+' px',value==null?'自动':value+' px']]}])
      if(!data.review.edits.length)return respond(data,'unchanged')
    }
    if(data.review){job=data;preview(data.review)}
    else respond(data,true)
  })
}
