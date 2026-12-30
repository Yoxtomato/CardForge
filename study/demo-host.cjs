const {randomUUID}=require('node:crypto')
const scheme='cardforge-demo'
const policy=[
  "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'",
  "img-src data: blob:", "font-src data:", "media-src data: blob:",
  "connect-src 'none'", "frame-src 'none'", "worker-src 'none'", "base-uri 'none'",
  "form-action 'none'", "object-src 'none'", "sandbox allow-scripts"
].join('; ')

// Deliver a one-use page on a separate origin. The main file:// document
// never parses the user's markup and retains its strict script policy.
function setupDemoHost(win){
  const wc=win.webContents, session=wc.session, pages=new Map()
  const deny=()=>new Response('演示已停止，请重新运行',{status:404})
  session.protocol.handle(scheme,request=>{
    const page=pages.get(request.url)
    if(!page||request.method!=='GET')return deny()
    pages.delete(request.url)
    return new Response(page,{
      headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
        'Referrer-Policy':'no-referrer','X-DNS-Prefetch-Control':'off',
        'Content-Security-Policy':policy,'X-Content-Type-Options':'nosniff',
        'Permissions-Policy':'camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(), usb=(), display-capture=(), fullscreen=()'}
    })
  })
  wc.on('will-frame-navigate',event=>{
    if(event.isMainFrame||!pages.has(event.url)||event.initiator?.parent)event.preventDefault()
  })
  session.setPermissionRequestHandler((_contents,_permission,reply)=>reply(false))
  session.setPermissionCheckHandler(()=>false)
  session.on('will-download',event=>event.preventDefault())
  session.webRequest.onBeforeRequest((details,reply)=>{
    const {url,resourceType}=details
    const cancel=/^(https?|wss?|ftp):/i.test(url)||
      (resourceType==='subFrame'&&!pages.has(url))||
      (url.startsWith('file:')&&!!details.frame?.parent)
    reply({cancel})
  })
  win.on('closed',()=>pages.clear())
  return code=>{
    if(typeof code!=='string'||!code.trim()||code.includes('\0')||code.length>120000)
      throw Error('演示代码无效或超过 120000 个字符')
    const url=scheme+'://'+randomUUID()+'/view'
    const prelude='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
      '<style>html{font:14px system-ui,sans-serif;color:#213551;background:white;overflow-wrap:anywhere}body{margin:0}canvas,svg,img{max-width:100%}</style>'+
      '<script>(()=>{'+
      'for(const key of ["RTCPeerConnection","webkitRTCPeerConnection"])Object.defineProperty(window,key,{value:undefined,configurable:false,writable:false});'+
      'const report=msg=>parent.postMessage({event:"demoError",message:String(msg).slice(0,200)},"*");'+
      'addEventListener("error",e=>report(e.message||"脚本未能运行"));'+
      'addEventListener("unhandledrejection",e=>report(e.reason));'+
      'addEventListener("securitypolicyviolation",e=>report("离线演示已拦截外部资源或受限操作 · "+e.effectiveDirective));'+
      '})()</script>'
    pages.set(url,prelude+code.replace(/^\s*<!doctype\s+html\s*>/i,''))
    setTimeout(()=>pages.delete(url),15000).unref()
    return url
  }
}
module.exports={scheme,setupDemoHost}
