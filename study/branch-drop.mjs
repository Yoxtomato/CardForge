// Candidates are computed in canvas units, independent of the translated drag
// preview. Keep the frontmost card first when manually placed trees overlap.
export function dragTargets(visible,selection){
  // Highlight only the hit cards. When dragging, carry the descendants of
  // each topmost hit exactly once, even when the box crossed several levels.
  const moving=new Set(), roots=new Set()
  for(const node of visible){
    if(moving.has(node.up))moving.add(node)
    else if(selection.has(node)){roots.add(node);moving.add(node)}
  }
  const targets=visible.slice().reverse().sort((a,b)=>b.treeRoot.layer-a.treeRoot.layer)
  return {moving,targets,roots}
}

export function dropCandidate({node,moving,targets,grouped,roots},x,y,zoom,free=false){
  if(grouped)return {kind:'free'}
  const multi=roots.size>1
  const blank=multi||node.up?'detach':'free'
  if(free)return {kind:blank}
  const margin=Math.min(7/zoom,8)
  for(const target of targets){
    const dx=x-target.x, dy=y-target.y
    if(dx<0||dx>target.w||dy < -margin||dy>target.h+margin)continue
    const inside=dy>=0&&dy<=target.h
    if(moving.has(target)){
      if(!inside)continue
      if(roots.has(target))return {kind:blank==='detach'?'stay':'free'}
      return {kind:'invalid',target}
    }
    // The leading and trailing bands also include the narrow gap between
    // sibling cards. A root has no parent stack, so its edges stay free.
    if(target.up){
      const band=Math.min(target.h*.29,Math.max(12/zoom,Math.min(30/zoom,target.h*.22)))
      const before=dy<band, after=dy>target.h-band
      if(before||after){
        const index=target.order+Number(after)-Number(target.parent===node.parent&&node.order<target.order)
        if(!multi&&target.parent===node.parent&&index===node.order)return {kind:'stay',target}
        return {kind:before?'before':'after',target,parentId:target.parent,index}
      }
    }
    if(!inside)continue
    if(!target.up && (dx<target.w*.08||dx>target.w*.92||dy<target.h*.12||dy>target.h*.88))continue
    if(!multi&&node.up===target&&node.order===target.kids.length-1)return {kind:'stay',target}
    return {kind:'child',target,parentId:target.id}
  }
  return {kind:blank}
}

// Recompute insertion indices after each removal, using the anchored card
// instead of the original sibling index. Apply as one undoable transaction.
export function selectionDrop(roots,{kind,target},dx,dy){
  const operations=[]
  if(kind==='detach'){
    for(const n of roots)operations.push({type:n.up?'reparent':'position',id:n.id,
      ...(n.up?{parentId:null}:{}),x:n.x+dx,y:n.y+dy})
  }else{
    const parent=kind==='child'?target:target.up
    const siblings=parent.kids.slice()
    const order=kind==='after'?[...roots].reverse():roots
    for(const n of order){
      const old=siblings.indexOf(n)
      if(old>=0)siblings.splice(old,1)
      const index=kind==='child'?siblings.length:siblings.indexOf(target)+Number(kind==='after')
      siblings.splice(index,0,n)
      if(old!==index)operations.push({type:'reparent',id:n.id,parentId:parent.id,index})
    }
    if(siblings.every((n,i)=>parent.kids[i]===n))return null
  }
  return {type:'moveSelection',operations}
}

export function dropAction(node,candidate,x,y){
  const {kind,parentId,index}=candidate
  if(kind==='invalid'||kind==='stay')return null
  if(kind==='detach')return {type:'reparent',id:node.id,parentId:null,x,y}
  if(kind==='child')return {type:'reparent',id:node.id,parentId}
  if(kind==='before'||kind==='after')return {type:'reparent',id:node.id,parentId,index}
  return null
}
