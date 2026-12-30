const { contextBridge, ipcRenderer } = require('electron')

const api = {}
for(const name of ['copyCards','pasteCards','cancelCut','cutActive'])api[name]=(...args)=>ipcRenderer.invoke('library:'+name,...args)
for (const method of ['state','select','folder','create','settings','add','relink','remove','bytes','save','reveal','cards','card',
  'openStudy','defaultRoot','relocate','openFolder','files','includeFile','revealFile','pasteImage','image','demoPage','clipboardDemo','mcpGrant','mcpRespond']) {
  api[method] = (...args) => ipcRenderer.invoke('library:' + method, ...args)
}
api.archive = (id,restore) => ipcRenderer.invoke('library:archive',id,restore)
api.onMcp = listener => {
  for(const name of ['ask','cancel','off'])
    ipcRenderer.on('mcp:'+name,(_event,data)=>listener(name,data))
}
api.onFilesChanged = listener => {
  ipcRenderer.on('library:filesChanged',(_event,id)=>listener(id))
}
api.finish = (...args) => ipcRenderer.sendSync('library:finish', ...args)
api.finishCard = (...args) => ipcRenderer.sendSync('library:finishCard', ...args)
contextBridge.exposeInMainWorld('library', api)
