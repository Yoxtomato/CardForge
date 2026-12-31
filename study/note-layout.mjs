import { layoutTree } from './layout.mjs'

// Manually placed roots can overlap. New, automatic trees still avoid the
// trees placed before them. During a drop preserve any affected neighbours.
export function layoutNotes(nodes, closed, keep = null) {
  const visible = [], boxes = []
  const roots = nodes.filter(n => !n.up)
  for (const root of roots) {
    const previousY = root.y
    const tree = layoutTree(root, closed)
    const left = root.originX
    let top = root.originY - root.y
    const right = left + tree.width
    // Empty space between the branches of a tall tree is usable for an
    // independent picture. Avoid sending it beneath the entire map.
    const occupied = root.image && !root.kids.length
      ? visible.map(n=>({left:n.x,right:n.x+n.w,top:n.y,bottom:n.y+n.h})) : boxes
    const obstacles = root.layer ? [] : occupied.filter(b => left < b.right + 24 && right + 24 > b.left)
      .sort((a,b) => a.top - b.top)
    for (const box of obstacles) {
      if (top < box.bottom + 24 && top + tree.height + 24 > box.top) top = box.bottom + 24
    }
    if (keep && !root.layer && Math.abs(top + root.y - previousY) > 1e-6) {
      keep.push({id:root.id,x:left,y:previousY})
      top = previousY - root.y
    }
    boxes.push({left, right, top, bottom:top + tree.height})
    for (const node of tree.visible) {
      node.treeRoot = root
      node.x += left
      node.y += top
      visible.push(node)
    }
  }
  const bounds = boxes.reduce((a,b) => ({
    left:Math.min(a.left,b.left), top:Math.min(a.top,b.top),
    right:Math.max(a.right,b.right), bottom:Math.max(a.bottom,b.bottom)
  }),boxes[0])
  return { visible, bounds }
}

// Run a drop on geometry alone. The live tree stays unchanged until SQLite
// commits, so a failed write or a cancelled drag cannot displace other cards.
export function planMove(nodes, closed, root, x, y, roots=[root]) {
  const positions=[{id:root.id,x,y}]
  for(const n of roots)if(n!==root)positions.push({id:n.id,x:n.x+(x-root.x),y:n.y+(y-root.y)})
  return planPositions(nodes,closed,positions)
}

// Project all directions onto one axis, with the destination at the low end.
// Each tree travels as a unit. Only visible card faces can block another tree.
export function planAlignment(nodes,closed,selection,direction){
  const roots=[...selection].filter(n=>!n.up)
  if(roots.length<2)return null
  const column=direction==='alignLeft'||direction==='alignRight'
  const end=direction==='alignRight'||direction==='alignDown'
  const [axis,size,cross,span]=column?['x','w','y','h']:['y','h','x','w']
  const front=n=>end?-n[axis]-n[size]:n[axis]
  const edge=roots.reduce((a,n)=>Math.min(a,front(n)),Infinity)
  const groups=new Map(roots.map(n=>[n,{distance:front(n)-edge,faces:[]}]))
  const fixed={distance:0,faces:[]}
  function measure(n,group){
    const start=front(n)
    group.faces.push({start,stop:start+n[size],lo:n[cross],hi:n[cross]+n[span]})
    if(!closed.has(n.id))for(const child of n.kids)measure(child,group)
  }
  for(const n of nodes)if(!n.up)measure(n,groups.get(n)??fixed)

  // The rear card can travel at most the initial gap plus the front card's
  // travel. Resolve shortest travel first so that chains and interleaved
  // branches settle in one command, regardless of the order of selection.
  const pending=new Set(groups.values())
  let blocker=fixed
  const eps=1e-6
  while(pending.size){
    let next
    for(const group of pending){
      if(group.distance>blocker.distance+eps){
        for(const a of group.faces)for(const b of blocker.faces){
          if(a.lo>=b.hi-eps||a.hi<=b.lo+eps||a.start<b.stop-eps)continue
          group.distance=Math.min(group.distance,blocker.distance+Math.max(0,a.start-b.stop))
        }
      }
      if(!next||group.distance<next.distance)next=group
    }
    pending.delete(next)
    blocker=next
  }
  if(!roots.some(n=>groups.get(n).distance>eps))return null
  const positions=roots.map(n=>{
    const delta=groups.get(n).distance*(end?1:-1)
    return {id:n.id,[axis]:n[axis]+delta,[cross]:n[cross]}
  })
  return planPositions(nodes,closed,positions)
}

function planPositions(nodes,closed,positions){
  const copies = new Map()
  function copy(n) {
    const twin = { id:n.id, x:n.x, y:n.y, originX:n.originX, originY:n.originY,
      w:n.w, h:n.h, layer:n.layer, image:n.image, up:!!n.up, kids:[] }
    copies.set(n,twin)
    return twin
  }
  const geometry = nodes.map(copy)
  for (const n of nodes) copies.get(n).kids = n.kids.map(child=>copies.get(child))
  const targets=new Map(positions.map(p=>[p.id,p]))
  for(const twin of geometry){
    const p=targets.get(twin.id)
    if(p)Object.assign(twin,{originX:p.x,originY:p.y,layer:1})
  }
  const keep = []
  layoutNotes(geometry,closed,keep)
  const [first,...group]=positions
  return {type:'move',...first,keep,...(group.length?{group}:{})}
}
