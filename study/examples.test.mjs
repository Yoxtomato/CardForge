import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs'
import catalog from './examples/catalog.cjs'
import lessons from './examples/lessons.json' with { type: 'json' }

const standardFontDataUrl = fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url)).replaceAll('\\','/')
const compact = text => text.replace(/\s+/g, '')

for (const [key, lesson] of Object.entries(lessons)) {
  test(lesson.name + ' · card tree and every highlighted PDF line match the manuscript', async () => {
    const {name, titles, cards} = catalog.examples[key]
    assert.equal(name, lesson.name)
    assert.deepEqual(titles, lesson.chapters.map(chapter => chapter.title))
    assert.equal(cards.length, 22)
    assert.equal(cards.filter(card => card.doc).length, 12)
    const visited = new Set()
    for (const card of cards) {
      assert.ok(!visited.has(card.id))
      if (card.parent === null) assert.equal(visited.size, 0)
      else assert.ok(visited.has(card.parent))
      visited.add(card.id)
    }
    for (const [index, chapter] of lesson.chapters.entries()) {
      const file = new URL(`./examples/${key}-${String(index+1).padStart(2,'0')}.pdf`, import.meta.url)
      const task = getDocument({data: new Uint8Array(readFileSync(file)), standardFontDataUrl})
      try {
        const pdf = await task.promise
        assert.equal(pdf.numPages, chapter.pages.length)
        for (const [p, source] of chapter.pages.entries()) {
          const page = await pdf.getPage(p+1)
          const lines = (await page.getTextContent()).items.filter(row => row.str?.trim())
          const excerpts = cards.filter(card => card.doc === index+1 && card.rects[0][0] === p+1)
          assert.equal(excerpts.length, source.items.length)
          for (const [i, card] of excerpts.entries()) {
            const item = source.items[i]
            assert.equal(card.title, item.title)
            assert.equal(card.body, item.note)
            const selected = card.rects.map(([number,x,y,w,h]) => {
              assert.equal(number, p+1)
              assert.ok(w>0 && h>0 && x>=0 && y>=0 && x+w<=page.view[2] && y+h<=page.view[3])
              const rows = lines.filter(({transform:t, width}) =>
                t[5]>=y && t[5]<=y+h && t[4]+width/2>=x && t[4]+width/2<=x+w)
              assert.ok(rows.length, card.title)
              return rows.map(line => line.str).join('')
            })
            assert.equal(compact(selected.join('')), compact(item.text), card.title)
          }
        }
      } finally {
        await task.destroy()
      }
    }
  })
}
