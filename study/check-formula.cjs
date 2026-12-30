const assert = require('node:assert/strict')

module.exports = async ({win,run,click,shot,wait,ready,state,input}) => {
  await ready()
  const {current} = await state()
  const snapshot = () => run("window.library.cards("+JSON.stringify(current.id)+").then(s=>s.cards)")
  const initial = await snapshot()
  const root = initial.find(c=>!c.parent&&!c.image)
  const branches = initial.filter(c=>c.parent===root.id).sort((a,b)=>a.order-b.order)
  assert.equal(branches.length,3)
  const selector = card => '.note[data-id="'+card.id+'"]'
  const count = (query,n) => 'document.querySelectorAll('+JSON.stringify(query)+').length==='+n
  const write = async (field,value) => {
    await input(field,value)
    await run("document.getElementById('"+field+"').dispatchEvent(new Event('input',{bubbles:true}))")
  }
  const edit = async (card,part='.noteText') => {
    await run("document.querySelector("+JSON.stringify(selector(card)+' '+part)+").dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))")
    await wait("!document.querySelector('#noteEditor').hidden && document.activeElement.id==='noteBody'")
  }
  const save = async () => {
    await click('#saveNote')
    await wait("document.querySelector('#noteEditor').hidden && !document.querySelector('#noteEditor').inert")
  }
  const fonts = () => run('document.fonts.ready.then(()=>true)')
  const source = () => run("document.querySelector('#noteBody').value")
  const invalid = '$\\frac{1}$'
  const mixed = '先保留 '+invalid+'，后面的 $x^2$ 仍可读取。'
  const rootText = selector(root)+' .noteText'
  await click('#newCard')
  await write('noteBody','令 a^2+b^2=c^2')
  await run("document.querySelector('#noteBody').setSelectionRange(2,13)")
  await click('#mathToggle')
  await click('#insertInline')
  assert.equal(await source(),'令 $a^2+b^2=c^2$')
  await wait(count('#mathPreview .mathInline .katex',1))
  await write('noteBody','')
  await click('#mathToggle')
  await click('#insertBlock')
  assert.equal(await source(),'$$\\frac{a}{b}$$')
  await wait(count('#mathPreview .mathBlock .katex',1))
  await click('#cancelNote')
  assert.deepEqual(await snapshot(),initial)
  // Check a long display equation, a matrix and escaped markup on a real card.
  const wide='矩阵与多项式\n$$A=\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}$$\n$$'+
    Array.from({length:12},(_,i)=>'a_{'+i+'}x^{'+i+'}').join('+')+'$$'
  await click('#newCard')
  await write('noteTitle','公式排版测试')
  await write('noteBody',wide+'\n<b>原文</b> $\\href{https://example.com}{x}$')
  await wait(count('#mathPreview .mathBlock .katex',2))
  await wait(count('#mathPreview .mathError',1))
  await save()
  await wait(count('#cards .mathBlock .katex',2))
  const widths=await run(`(()=>{
    const text=document.querySelector('.noteText:has(.mathBlock)')
    return [text.clientWidth,text.scrollWidth,text.closest('.note').offsetWidth,
      text.querySelectorAll('a,b,img,script').length,text.querySelectorAll('.mathError').length]
  })()`)
  assert.ok(widths[2]>420&&widths[2]<=800,JSON.stringify(widths))
  assert.ok(widths[1]<=widths[0]+1,JSON.stringify(widths))
  assert.deepEqual(widths.slice(-2),[0,1])
  await click('#undoCard')
  await wait(count('#cards .mathBlock',0))
  assert.deepEqual(await snapshot(),initial)
  console.log('PASS L04 formula insert buttons, matrix, width limits and literal HTML')
  await click('#newCard')
  await write('noteTitle','周期与频率 · 多项式展开')
  await write('noteBody','逐项观察各阶系数。\n$$P(x)='+Array.from({length:36},(_,i)=>'a_{'+i+'}x^{'+i+'}').join('+')+'$$')
  await save()
  await wait(count('#cards .expandMath',1))
  const metrics=()=>run(`(()=>{
    const text=document.querySelector('.noteText:has(.expandMath)')
    const box=text.querySelector('.mathBlock')
    return [text.closest('.note').offsetWidth,Number(box.style.zoom),text.scrollWidth<=text.clientWidth+1]
  })()`)
  assert.deepEqual(await metrics(),[800,.85,true])
  await click('#minus')
  assert.deepEqual(await metrics(),[800,.85,true])
  await click('.expandMath')
  await wait("!!document.querySelector('#formulaViewer[open] .katex')")
  assert.ok(await run("document.querySelector('#formulaViewer .mathScroll').scrollWidth>document.querySelector('#formulaViewer .mathScroll').clientWidth"))
  await click('#formulaViewer button')
  await click('#undoCard')
  await wait(count('#cards .mathBlock',0))
  assert.deepEqual(await snapshot(),initial)
  console.log('PASS auto width, zoom stability, readable wide formula and expanded view')
  await edit(root)
  await write('noteTitle','保持率 $R(t)$')
  await write('noteBody',mixed)
  await wait(count('#mathPreview .mathError',1))
  await shot('formula-invalid')
  await save()
  await wait(count(rootText+' .mathError',1))
  assert.equal(await run("document.querySelector('"+selector(root)+" .noteHeading').textContent"),'保持率 $R(t)$')
  assert.ok(await run(count('.noteHeading .katex',0)))
  assert.ok(await run("document.querySelector('"+rootText+" .mathError').textContent.includes('frac')"))
  assert.ok(await run(count(rootText+' .mathInline .katex',1)))
  const broken = await snapshot()
  await edit(root,'.mathError')
  assert.equal(await source(),mixed)
  await write('noteBody','取消修改 $x$')
  await click('#cancelNote')
  assert.deepEqual(await snapshot(),broken)
  const formula = '用 $R(t)$ 表示记忆保持率。\n$$R(t)=e^{-t/\\tau}$$\n$\\tau$ 越大，遗忘越慢。'
  await edit(root,'.katex')
  assert.equal(await source(),mixed)
  await write('noteTitle','遗忘曲线 · 指数模型')
  await write('noteBody',formula)
  await wait(count('#mathPreview .mathBlock .katex',1))
  await save()
  await wait(count(rootText+' .mathBlock .katex',1))
  const fixed = await snapshot()
  assert.equal(fixed.find(c=>c.id===root.id).body,formula)
  await click('#undoCard')
  await wait(count(rootText+' .mathError',1))
  assert.deepEqual(await snapshot(),broken)
  await click('#redoCard')
  await wait(count(rootText+' .mathBlock .katex',1))
  assert.deepEqual(await snapshot(),fixed)
  const examples = [
    ['初始保持率','刚学完时，$t=0$。\n$$R(0)=e^0=1$$'],
    ['记忆半衰期','当 \\(R(t)=0.5\\) 时，解得\n\\[t=\\tau\\ln 2\\]'],
    ['估算复习间隔','取 $\\tau=3$ 天，约两天后复习。\n$$3\\ln 2\\approx 2.08$$']
  ]
  for (const [i,[title,body]] of examples.entries()) {
    await edit(branches[i])
    await write('noteTitle',title)
    await write('noteBody',body)
    await save()
    await wait(count(selector(branches[i])+' .mathBlock .katex',1))
  }
  await fonts()
  await click('#fit')
  await wait(count('.noteText .mathInline .katex',5))
  assert.ok(await run(count('.noteText .mathBlock .katex',4)))
  assert.ok(await run(count('.noteText .mathError',0)))
  assert.ok(await run("[...document.querySelectorAll('.noteText')].every(n=>n.scrollWidth<=n.clientWidth+1 && n.scrollHeight<=n.clientHeight+1)"))
  // A press on the displayed formula must still move the entire branch.
  const point=()=>run(`(()=>{
    const r=document.querySelector('${rootText} .mathBlock .katex').getBoundingClientRect()
    return [Math.round(r.left+r.width/2),Math.round(r.top+r.height/2)]
  })()`)
  const [x,y]=await point()
  for(const [type,dy] of [['mouseMove',0],['mouseDown',0],['mouseMove',-44],['mouseUp',-44]]){
    win.webContents.sendInputEvent({type,x,y:y+dy,button:'left',clickCount:1,
      modifiers:type==='mouseDown'||(type==='mouseMove'&&dy)?['leftButtonDown']:[]})
  }
  await wait(`!document.querySelector('#map').classList.contains('movingRoot') &&
    document.querySelector('${rootText} .mathBlock .katex').getBoundingClientRect().bottom<${y-15}`)
  assert.deepEqual(await point(),[x,y-44])
  await click('#fit')
  const end = await snapshot()
  assert.deepEqual(end.find(c=>c.image),initial.find(c=>c.image))
  await shot('formula-cards')
  await edit(root,'.mathBlock .katex')
  assert.equal(await source(),formula)
  await wait(count('#mathPreview .mathInline .katex',2))
  await wait(count('#mathPreview .mathBlock .katex',1))
  await fonts()
  await shot('formula-preview')
  await click('#cancelNote')
  await click('#fit')
  assert.deepEqual(await snapshot(),end)
  console.log('PASS L04 mixed math, errors, literal title, source editing, cancel, undo/redo, live preview and saved cards')
}
