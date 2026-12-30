const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {app}=require('electron')
const {initialize}=require('./study-file.cjs')
const {DB_NAME}=require('./portable-files.cjs')
const {initialView}=require('./library.cjs')

function fixture(count,mode){
  return Array.from({length:count},(_,i)=>{
    const title='摆长实验 '+(i+1)
    const length=10+i%90
    // Unique content on every card avoids a misleading cache hit for whole notes.
    const lines=['第 '+(i+1)+' 次，摆长 '+length+' cm，记录摆动十次所用的时间。','保持起始角度一致，比较结果。']
    let body=lines.join('\n')
    if(mode==='markdown'){
      switch(i%10){
        case 0:body='| 变量 | 数值 |\n| --- | ---: |\n| 摆长 | '+length+' cm |\n| 编号 | '+(i+1)+' |';break
        case 1:case 2:body=lines[0]+'\n$$T = 2\\pi\\sqrt{L/g}$$';break
        case 3:case 4:body=lines.map(s=>'- '+s).join('\n');break
        case 5:case 6:body='**数据采集**\n'+lines[0];break
      }
    }
    return {id:'n'+i,title,body,color:i%6,parent:i?'n'+Math.floor((i-1)/10):null,
      ordinal:i?(i-1)%10:0,x:0,y:0}
  })
}

const round=n=>Math.round(n*10)/10
// Hidden Chromium windows may throttle requestAnimationFrame to 1 Hz.
// Measure input handler + synchronous layout, never extrapolate screen FPS.
function interactions(){
  const map=document.querySelector('#map'),root=document.querySelector('#cards .rootNote')
  const bounds=()=>root.getBoundingClientRect()
  const pointer=(type,x)=>map.dispatchEvent(new PointerEvent(type,{bubbles:true,button:2,clientX:x,clientY:440}))
  const wheel=deltaY=>map.dispatchEvent(new WheelEvent('wheel',{cancelable:true,clientX:740,clientY:400,deltaY}))
  const sample=action=>{
    const times=[]
    for(let i=0;i<12;i++){
      const start=performance.now()
      action(i)
      bounds()
      times.push(performance.now()-start)
    }
    times.sort((a,b)=>a-b)
    return {samples:times.length,medianMs:+((times[5]+times[6])/2).toFixed(2),maxMs:+times.at(-1).toFixed(2)}
  }
  const initial=bounds()
  // Synthetic pointers do not have a native pointer capture session.
  map.setPointerCapture=()=>{}
  try{
    pointer('pointerdown',700)
    pointer('pointermove',708)
    const pan=sample(i=>pointer('pointermove',720+i*12))
    if(bounds().left-initial.left<100)throw Error('Pan did not move the map')
    pointer('lostpointercapture',852)
    let peak=0
    const zoom=sample(i=>{
      wheel(i<6?-55:55)
      if(i===5)peak=bounds().width
    })
    if(peak<=initial.width||Math.abs(bounds().width-initial.width)>1)throw Error('Zoom did not scale the map')
    return {pan,zoom}
  }finally{delete map.setPointerCapture}
}

module.exports=async(win,profile,choices)=>{
  assert.ok(process.argv.includes('--check')&&!process.env.CARDFORGE_RESTART_CHECK)
  assert.equal(profile,process.env.CARDFORGE_DATA_DIR)
  assert.equal(path.dirname(profile),path.resolve(__dirname,'..','.tmp'))
  assert.match(path.basename(profile),/^study-check-[A-Za-z0-9]{6}$/)
  assert.ok(!win.isVisible())
  const count=Number(process.env.CARDFORGE_BENCH_SIZE||100)
  const mode=process.env.CARDFORGE_BENCH_MODE||'plain'
  assert.ok([100,1000,5000,10000].includes(count)&&['plain','markdown'].includes(mode))
  const wc=win.webContents,run=script=>wc.executeJavaScript(script)
  wc.setBackgroundThrottling(false)
  const wait=async expr=>{
    const start=Date.now()
    while(!await run(expr)){
      if(Date.now()-start>90000)throw Error('Timed out waiting for '+expr)
      await new Promise(resolve=>setTimeout(resolve,20))
    }
  }
  const ready="!document.body.inert && document.querySelector('#cards').dataset.ready"
  await wait(ready+"==='zh' && document.querySelector('#pages').dataset.done")
  const folder=path.join(profile,'benchmark')
  fs.mkdirSync(folder)
  const id='benchmark-'+mode+'-'+count
  initialize(folder,{id,name:'测量练习',cards:fixture(count,mode),
    existing:{view:JSON.stringify({...initialView,x:520,y:80,open:false})}})
  const sqliteBytes=fs.statSync(path.join(folder,DB_NAME)).size
  choices.push([folder])
  const settled='(()=>{document.body.getBoundingClientRect();return performance.now()})()'
  const start=await run('(()=>{const t=performance.now();document.querySelector("#browseFolder").click();return t})()')
  await wait(ready+'==='+JSON.stringify(id))
  await run('document.fonts.ready.then(()=>true)')
  const openMs=round((await run(settled))-start)
  const stats=await run('({cards:document.querySelectorAll("#cards .note").length,domElements:document.querySelectorAll("*").length,tables:document.querySelectorAll("#cards table").length,formulas:document.querySelectorAll("#cards .katex").length})')
  assert.equal(stats.cards,count)
  if(mode==='markdown')assert.ok(stats.tables>0&&stats.formulas>0,'Missing Markdown table or formula')
  const memory=app.getAppMetrics().find(item=>item.pid===wc.getOSProcessId())?.memory
  const rendererWorkingSetMiB=memory?.workingSetSize?round(memory.workingSetSize/1024):null
  const report={mode,count,sqliteBytes,openMs,...stats,rendererWorkingSetMiB}
  console.log('BENCH_OPEN',JSON.stringify(report))

  Object.assign(report,await run('('+interactions.toString()+')()'))
  const root='document.querySelector("#cards .rootNote")'
  await run('document.querySelector("#cards .note:not(.rootNote)").dataset.probe="sibling"')
  const edit=await run('(()=>{const t=performance.now();'+root+'.dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));return t})()')
  await wait('!document.querySelector("#noteEditor").hidden')
  report.editorOpenMs=round((await run(settled))-edit)
  const save=await run('(()=>{const body=document.querySelector("#noteBody");body.value+="\\n\\n观察完成";body.dispatchEvent(new Event("input",{bubbles:true}));const t=performance.now();document.querySelector("#saveNote").click();return t})()')
  await wait('document.querySelector("#noteEditor").hidden && !document.querySelector("#noteEditor").inert && '+root+'.textContent.includes("观察完成")')
  report.editSaveMs=round((await run(settled))-save)
  assert.ok(await run('!!document.querySelector("#cards [data-probe=sibling]")'),'Saving a note unexpectedly replaced other cards')
  report.electron=process.versions.electron
  report.viewport=await run('[innerWidth,innerHeight,devicePixelRatio]')
  console.log('BENCH_RESULT',JSON.stringify(report))
  win.close()
}
