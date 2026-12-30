const gapX = 76 // Includes space for the branch switch.
const gapY = 16

// Coordinates and bounds cover the visible cards in world units.
export function layoutTree(root, collapsed = new Set()) {
  const visible = []
  let width = 0

  function measure(node) {
    let childrenHeight = 0
    if (!collapsed.has(node.id)) {
      for (const child of node.kids) {
        if (childrenHeight) childrenHeight += gapY
        childrenHeight += measure(child)
      }
    }
    node.span = Math.max(node.h, childrenHeight)
    return node.span
  }

  function place(node, x, top) {
    visible.push(node)
    node.x = x
    node.y = top + (node.span - node.h) / 2
    width = Math.max(width, x + node.w)
    if (collapsed.has(node.id) || !node.kids.length) return

    // Center the entire stack, including the descendants of each child.
    const stack = node.kids.reduce((h, child) => h + child.span + gapY, -gapY)
    let y = top + (node.span - stack) / 2
    for (const child of node.kids) {
      place(child, x + node.w + gapX, y)
      y += child.span + gapY
    }
  }

  const height = measure(root)
  place(root, 0, 0)
  return { visible, width, height }
}
