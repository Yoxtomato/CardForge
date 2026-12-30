const {app,BrowserWindow,Menu,dialog}=require('electron')
const path=require('node:path')
const {scheme}=require('./demo-host.cjs')
require('electron').protocol.registerSchemesAsPrivileged([{scheme,privileges:{standard:true}}])
const test=process.argv.includes('--check')
const temp=path.join(__dirname,'..','.tmp')
const resume=test&&process.env.CARDFORGE_RESTART_CHECK
if(test)require('node:fs').mkdirSync(temp,{recursive:true})
if(resume&&(!/^study-check-[a-zA-Z0-9]{6}$/.test(resume)||
   !require('node:fs').existsSync(path.join(temp,resume,'restart.json'))))throw Error('Missing restart fixture')
const profile=!test ? path.join(temp,'study-profile') : resume ? path.join(temp,resume)
                   : require('node:fs').mkdtempSync(path.join(temp,'study-check-'))
if(test)process.env.CARDFORGE_DATA_DIR=profile
require('node:fs').mkdirSync(profile,{recursive:true})
app.setPath('userData',profile)
if(!test&&!app.requestSingleInstanceLock())app.quit()
else app.whenReady().then(async()=>{
  Menu.setApplicationMenu(null)
  const location=process.env.CARDFORGE_DATA_DIR||path.join(app.getPath('appData'),'CardForge','Study')
  require('node:fs').mkdirSync(location,{recursive:true})
  const win=new BrowserWindow({width:1460,height:920,minWidth:850,minHeight:590,show:false,backgroundColor:'#eff2f6',webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'preload.cjs')}})
  app.on('second-instance',()=>{if(win.isMinimized())win.restore();win.focus()})
  const choices=[]
  choices.revealed=[]
  choices.opened=[]
  await require('./library-ipc.cjs')(win,path.join(location,'study-library.sqlite'),options=>{
    if(!test)return dialog.showOpenDialog(win,options)
    if(!choices.length)throw Error('Unexpected dialog')
    const paths=choices.shift()
    return {canceled:!paths.length,filePaths:paths}
  },test ? item=>choices.revealed.push(item) : undefined,test ? item=>choices.opened.push(item) : undefined,
    test ? ()=>choices.clipboardImage : undefined,test ? ()=>choices.clipboardText||'' : undefined,
    test ? {write({text,html}){choices.clipboardText=text;choices.clipboardHTML=html},
      readHTML(){return choices.clipboardHTML||''}} : undefined)
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',e=>e.preventDefault())
  if(test)win.webContents.on('console-message',e=>console.log(e.message))
  await win.loadFile(path.join(__dirname,'index.html'))
  if(test){
    console.log('CHECK_PROFILE',profile)
    if(process.argv.includes('--performance-check'))await require('./check-performance.cjs')(win,profile,choices)
    else if(process.argv.includes('--markdown-check'))await require('./check-markdown.cjs')(win,profile,choices)
    else if(process.argv.includes('--excerpt-check'))await require('./check-excerpt.cjs')(win,profile,choices)
    else if(process.argv.includes('--width-check'))await require('./check-width.cjs')(win,profile)
    else if(process.argv.includes('--find-check'))await require('./check-find.cjs')(win,profile,choices)
    else if(process.argv.includes('--keys-check'))await require('./check-keys.cjs')(win,profile,choices)
    else if(process.argv.includes('--demo-check'))await require('./check-demo.cjs')(win,profile,choices)
    else if(process.argv.includes('--structure-check'))await require('./check-structure.cjs')(win,profile)
    else if(process.argv.includes('--mcp-check'))await require('./check-mcp.cjs')(win,profile)
    else if(resume)await require('./check-library.cjs').restart(win,profile)
    else await require('./check.cjs')(win,profile,choices)
  }
  else {win.maximize();win.show()}
}).catch(e=>{console.error(e);if(!test)dialog.showErrorBox('无法打开学习库',e.message);app.exit(1)})
app.on('window-all-closed',()=>app.quit())
