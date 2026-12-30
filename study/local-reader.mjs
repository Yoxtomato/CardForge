import {mountText} from './pdf-text.mjs'

const clamp = (n, min, max) => Math.min(max, Math.max(min, n))
const zoomOf = n => clamp(Number(n) || 1, .65, 2.4)
const fraction = n => clamp(Number(n) || 0, 0, 1)
const asset = name => new URL('../node_modules/pdfjs-dist/' + name + '/', import.meta.url).href
const gap = 12 // .page margin in style.css

// Keep positions independent of the panel width. Internal page indices start at zero.
export function createLocalReader(pdf, scroll, onPosition, onError) {
  let current

  function indexAt(s, y) {
    let lo = 0, hi = s.book.numPages
    while (lo + 1 < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (s.tops[mid] <= y) lo = mid
      else hi = mid
    }
    return lo
  }

  function getPosition() {
    const s = current
    if (!s) return null
    if (!s.width || s.restoreOnShow || !scroll.clientWidth) return { ...s.position }
    const i = indexAt(s, scroll.scrollTop)
    return {
      page: i + 1,
      offset: fraction((scroll.scrollTop - s.tops[i]) / height(s, i)),
      left: s.width > s.fit ? fraction(scroll.scrollLeft / (s.width - s.fit)) : 0,
      zoom: s.position.zoom
    }
  }

  function height(s, i) {
    return Math.max(1, Math.round(s.width * s.ratios[i]))
  }

  function place(s, i, wrap) {
    wrap.style.top = s.tops[i] + 'px'
    wrap.style.height = height(s, i) + 'px'
  }

  // Unvisited pages use the opening page's aspect ratio. When we discover a
  // different size, move the strip under the same page and fractional offset.
  function layout(s, position) {
    s.position = position
    // A pending page resolution can arrive after the panel was collapsed.
    // Its saved anchor must survive until the show/resize pass.
    s.restoreOnShow = !scroll.clientWidth
    s.fit = s.restoreOnShow ? (s.fit ?? 480) : Math.max(1, scroll.clientWidth - 20)
    s.width = Math.round(s.fit * position.zoom)
    for (let i = 0; i < s.book.numPages; i++) {
      s.tops[i + 1] = s.tops[i] + height(s, i) + gap
    }
    s.strip.style.width = s.width + 'px'
    s.strip.style.height = s.tops[s.book.numPages] + 'px'
    for (const [i, entry] of s.mounted) place(s, i, entry.wrap)
    if (s.restoreOnShow) return
    const index = position.page - 1
    scroll.scrollTop = s.tops[index] + height(s, index) * position.offset
    scroll.scrollLeft = position.left * Math.max(0, s.width - s.fit)
  }

  function release(s, i) {
    const entry = s.mounted.get(i)
    s.mounted.delete(i)
    entry.text?.destroy()
    entry.task?.cancel()
    entry.page?.cleanup()
    entry.wrap.remove()
    if (entry.canvas) entry.canvas.width = entry.canvas.height = 0
  }

  function indexExcerpts(s, excerpts, activeId) {
    s.activeId = activeId
    s.rects.clear()
    s.firstPage.clear()
    for (const {id, rects, ink, preset} of excerpts) {
      for (const rect of rects) {
        const i = rect[0] - 1
        if (!Number.isInteger(i) || i < 0 || i >= s.book.numPages || !rect[3] || !rect[4]) continue
        if (!s.firstPage.has(id)) s.firstPage.set(id, i)
        if (!s.rects.has(i)) s.rects.set(i, [])
        s.rects.get(i).push({id, rect, ink, preset})
      }
    }
  }

  // Rebuild only the marks on mounted pages. Selection and the raster
  // canvas survive edits on the map, including deleting and undoing notes.
  function refresh(s) {
    for (const [i, entry] of s.mounted) if (entry.base) highlight(s,i,entry.wrap,entry.base)
  }

  function setExcerpts(excerpts, activeId) {
    const s = current
    if (!s) return
    s.excerpts = excerpts
    s.activeId = activeId
    if (!s.book) return
    indexExcerpts(s, excerpts, activeId)
    refresh(s)
  }

  function activate(id, jump = false) {
    const s = current
    if (!s?.width || s.opening != null || !s.firstPage.has(id)) return false
    s.activeId = id
    if (jump) {
      s.jumpTo = s.firstPage.get(id)
      scroll.scrollTop = s.tops[s.jumpTo]
      mount(s, s.jumpTo)
    }
    refresh(s)
    if (jump) schedule()
    return true
  }

  // Marks are in page coordinates. Keep the text layer on top for drag
  // selection, and resolve single clicks from the rendered mark geometry.
  function highlight(s, i, wrap, viewport) {
    for (const old of wrap.querySelectorAll('.pdfHighlight')) old.remove()
    const layer = wrap.querySelector('.textLayer')
    for (const {id,rect:[, x, y, w, h],ink,preset} of s.rects.get(i) ?? []) {
      const [x1, y1] = viewport.convertToViewportPoint(x, y)
      const [x2, y2] = viewport.convertToViewportPoint(x + w, y + h)
      const active = s.activeId === id
      const mark = document.createElement(active ? 'mark' : 'span')
      mark.className = 'pdfHighlight'
      mark.dataset.card = id
      mark.style.setProperty('--highlight', preset ? '#ffe061' : ink)
      if (preset) mark.classList.add('presetMark')
      Object.assign(mark.style, {
        left: Math.min(x1, x2) / viewport.width * 100 + '%',
        top: Math.min(y1, y2) / viewport.height * 100 + '%',
        width: Math.abs(x2 - x1) / viewport.width * 100 + '%',
        height: Math.abs(y2 - y1) / viewport.height * 100 + '%'
      })
      wrap.insertBefore(mark,layer)
      if (active && s.jumpTo === i && !s.restoreOnShow) {
        const point = mark.getBoundingClientRect()
        const panel = scroll.getBoundingClientRect()
        scroll.scrollTop += point.top - panel.top - scroll.clientHeight * .32
        if (s.width > s.fit) {
          const margin = Math.max(12, (scroll.clientWidth - point.width) / 2)
          scroll.scrollLeft += point.left - panel.left - margin
        }
        s.jumpTo = null
      }
    }
  }

  async function paint(s, i, entry, initialPage) {
    const active = () => current === s && s.mounted.get(i) === entry
    try {
      const page = initialPage ?? await s.book.getPage(i + 1)
      if (!active()) return
      entry.page = page
      const base = page.getViewport({ scale: 1 })
      const ratio = base.height / base.width
      if (s.ratios[i] !== ratio) {
        const anchor = getPosition()
        s.ratios[i] = ratio
        layout(s, anchor)
        schedule()
      }
      entry.base = base
      highlight(s, i, entry.wrap, base)
      const h = height(s, i)
      const dpr = Math.min(clamp(window.devicePixelRatio || 1, 1.5, 2.5),
        8192 / Math.max(s.width, h), Math.sqrt(8_000_000 / (s.width * h)))
      const viewport = page.getViewport({ scale: s.width * dpr / base.width })
      const canvas = entry.canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      entry.task = page.render({ canvas, viewport })
      await entry.task.promise
      if (!active()) return
      entry.wrap.prepend(canvas)
      const cssViewport = page.getViewport({scale:s.width / base.width})
      entry.text = mountText(pdf, page, entry.wrap, cssViewport)
      await entry.text.ready
    } catch (error) {
      if (!active()) return
      entry.wrap.textContent = '第 ' + (i + 1) + ' 页无法显示'
      entry.error = error
      if (s.opening !== i) onError(entry.wrap.textContent + '。' + error.message)
    } finally {
      entry.task = null
    }
  }

  function mount(s, i, initialPage) {
    if (s.mounted.has(i)) return s.mounted.get(i)
    const wrap = document.createElement('div')
    wrap.className = 'page'
    wrap.dataset.page = String(i + 1)
    Object.assign(wrap.style, { position: 'absolute', width: '100%' })
    place(s, i, wrap)
    // DOM order must match reading order even on upward scrolling.
    const next = [...s.strip.children].find(el=>Number(el.dataset.page)>i+1)
    s.strip.insertBefore(wrap,next||null)
    const entry = { wrap }
    s.mounted.set(i, entry)
    entry.ready = paint(s, i, entry, initialPage)
    return entry
  }

  function update(s) {
    if (current !== s || !s.width || s.restoreOnShow || !scroll.clientWidth) return
    const first = indexAt(s, scroll.scrollTop)
    const last = indexAt(s, scroll.scrollTop + scroll.clientHeight)
    for (const i of s.mounted.keys()) {
      if (i < first - 1 || i > last + 1) release(s, i)
    }
    for (let i = first; i <= Math.min(last + 1, s.book.numPages - 1); i++) mount(s, i)
    if (first > 0) mount(s, first - 1)
    s.position = getPosition()
    if (s.opening == null) onPosition({ ...s.position })
  }

  function schedule() {
    const s = current
    if (!s?.width || s.frame) return
    s.frame = requestAnimationFrame(() => {
      s.frame = 0
      update(s)
    })
  }

  async function resize(zoom) {
    const s = current
    if (!s) return
    const position = getPosition()
    position.zoom = zoomOf(zoom ?? position.zoom)
    s.position = position
    if (!s.width) return
    if (!scroll.clientWidth) {
      s.restoreOnShow = true
      return
    }
    for (const i of s.mounted.keys()) release(s, i)
    layout(s, position)
    const anchor = mount(s, position.page - 1)
    update(s)
    await anchor.ready
  }

  function close() {
    const s = current
    if (!s) return
    current = null
    scroll.removeEventListener('scroll', schedule)
    if (s.frame) cancelAnimationFrame(s.frame)
    for (const i of s.mounted.keys()) release(s, i)
    s.strip.remove()
    s.loading?.destroy().catch(error => console.warn('PDF 关闭失败', error))
  }

  async function open(bytes, position, excerpts = [], activeId = null, jump = false) {
    close()
    const strip = document.createElement('div')
    Object.assign(strip.style, { position: 'relative', margin: '0 auto', overflowAnchor: 'none' })
    scroll.replaceChildren(strip)
    const s = current = {
      strip, mounted: new Map(), rects: new Map(), firstPage:new Map(), excerpts, activeId,
      position: {
        page: Math.max(1, Math.floor(Number(position?.page) || 1)),
        offset: fraction(position?.offset), left: fraction(position?.left), zoom: zoomOf(position?.zoom)
      }
    }
    try {
      s.loading = pdf.getDocument({
        data: bytes, isEvalSupported: false,
        cMapUrl: asset('cmaps'), cMapPacked: true,
        standardFontDataUrl: asset('standard_fonts'), wasmUrl: asset('wasm')
      })
      s.book = await s.loading.promise
      if (current !== s) return
      const count = s.book.numPages
      indexExcerpts(s, s.excerpts, s.activeId)
      if (jump && s.firstPage.has(s.activeId)) {
        s.jumpTo = s.firstPage.get(s.activeId)
        s.position.page = s.jumpTo + 1
        s.position.offset = s.position.left = 0
      }
      s.position.page = Math.min(count, s.position.page)
      s.opening = s.position.page - 1
      const page = await s.book.getPage(s.position.page)
      if (current !== s) return
      const base = page.getViewport({ scale: 1 })
      s.ratios = new Float64Array(count).fill(base.height / base.width)
      s.tops = new Float64Array(count + 1)
      layout(s, s.position)
      scroll.addEventListener('scroll', schedule, { passive: true })
      let target = mount(s, s.opening, page)
      // A resize can swap out the initial canvas while PDF.js is still painting.
      while (target) {
        await target.ready
        if (current !== s) return
        if (s.mounted.get(s.opening) === target) {
          if (target.error) throw target.error
          break
        }
        target = s.mounted.get(s.opening)
      }
      if (current !== s) return
      s.opening = null
      update(s)
    } catch (error) {
      if (current !== s) return
      close()
      throw error
    }
  }

  return { open, resize, getPosition, close, setExcerpts, activate }
}
