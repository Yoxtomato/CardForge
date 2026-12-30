import test from 'node:test'
import assert from 'node:assert/strict'
import { layoutTree } from './layout.mjs'

const card = (id, w, h, ...kids) => ({ id, w, h, kids })
const positions = ({ visible }) => visible.map(n => [n.id, n.x, n.y, n.span])

test('a tall first card contributes its full height to centering', () => {
  const root = card(0, 120, 40, card(1, 90, 492), card(2, 140, 86))
  const result = layoutTree(root)
  assert.deepEqual(positions(result), [[0, 0, 277, 594], [1, 196, 0, 492], [2, 196, 508, 86]])
  assert.equal(result.width, 336)
  assert.equal(result.height, 594)
})

test('a taller parent centers the shorter stack of children', () => {
  const root = card(0, 100, 201, card(1, 20, 40), card(2, 60, 60))
  assert.deepEqual(positions(layoutTree(root)), [[0, 0, 0, 201], [1, 176, 42.5, 40], [2, 176, 98.5, 60]])
})

test('folding the root preserves nested folds and restores the same geometry', () => {
  const branch = card(1, 80, 52, card(2, 90, 50), card(3, 240, 30))
  const root = card(0, 160, 80, branch, card(4, 70, 40))
  const folded = new Set()
  const initial = positions(layoutTree(root, folded))
  assert.deepEqual(initial, [
    [0, 0, 36, 152], [1, 236, 22, 96], [2, 392, 0, 50], [3, 392, 66, 30], [4, 236, 112, 40]
  ])
  folded.add(1)
  folded.add(0)
  const single = layoutTree(root, folded)
  assert.deepEqual(positions(single), [[0, 0, 0, 80]])
  assert.deepEqual([single.width, single.height], [160, 80])
  folded.delete(0)
  const partial = layoutTree(root, folded)
  assert.deepEqual(positions(partial), [[0, 0, 14, 108], [1, 236, 0, 52], [4, 236, 68, 40]])
  assert.deepEqual([partial.width, partial.height], [316, 108])
  folded.delete(1)
  assert.deepEqual(positions(layoutTree(root, folded)), initial)
})

test('variable-sized subtrees never overlap and bounds stay tight for all folds', () => {
  const root = card(0, 75, 43,
    card(1, 180, 25, card(2, 22, 80), card(3, 115, 128)),
    card(4, 60, 55, card(5, 555, 16), card(6, 52, 275)),
    card(7, 388, 96))
  for (const folded of [[], [1], [4], [1, 4], [0]]) {
    const { visible, width, height } = layoutTree(root, new Set(folded))
    assert.equal(Math.min(...visible.map(n => n.x)), 0)
    assert.equal(Math.min(...visible.map(n => n.y)), 0)
    assert.equal(Math.max(...visible.map(n => n.x + n.w)), width)
    assert.equal(Math.max(...visible.map(n => n.y + n.h)), height)
    for (const [i, a] of visible.entries()) {
      for (const b of visible.slice(i + 1)) {
        assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y)
      }
    }
  }
})
