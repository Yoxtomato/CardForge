// Explicit one-time migration without starting a visible application window.
const path = require('node:path')
const fs = require('node:fs')
const { DatabaseSync } = require('node:sqlite')
const assert = require('node:assert/strict')
const { PortableLibrary } = require('./portable-library.cjs')
const { DB_NAME } = require('./portable-files.cjs')
const { inspect } = require('./study-file.cjs')

async function migrate() {
  if(process.argv[2]!=='--migrate')throw Error('先关闭 CardForge，再使用 --migrate')
  const profile=process.env.CARDFORGE_DATA_DIR || path.join(process.env.APPDATA,'CardForge','Study')
  const old=path.join(profile,'study-library.sqlite')
  const root=path.join(process.env.CARDFORGE_DATA_DIR || path.resolve(__dirname,'..'),'学习集')
  if(!fs.existsSync(old))throw Error('未找到旧库')
  if(fs.existsSync(path.join(profile,'study-index.sqlite')))throw Error('本机已有索引，跳过一次性迁移')
  const lib=await PortableLibrary.open(old,root)
  try {
    const state=lib.state()
    console.log('一致性备份',lib.backupPath)
    const snapshot=new DatabaseSync(lib.backupPath,{readOnly:true})
    try {
      for(const entry of [...state.catalog,...state.deleted]) {
        const info=inspect(entry.folder)
        const dbname=path.join(entry.folder,DB_NAME)
        const db=new DatabaseSync(dbname,{readOnly:true})
        try {
          if(snapshot.prepare('SELECT 1 FROM studies WHERE id=?').get(entry.id) &&
             snapshot.prepare("SELECT 1 FROM sqlite_schema WHERE name='cards'").get()) {
            const read=database=>database.prepare('SELECT study,id,title,body,color,parent,x,y,ordinal FROM cards WHERE study=? ORDER BY id').all(entry.id)
            assert.deepEqual(read(db),read(snapshot))
          }
          const paths=db.prepare('SELECT path FROM books').all()
          const missing=paths.filter(r=>!fs.existsSync(path.join(entry.folder,r.path))).length
          console.log(entry.folder,info.cardCount,'张卡片',paths.length,'份文档',missing,'个待重新关联')
        } finally { db.close() }
      }
      assert.equal(state.selected,snapshot.prepare('SELECT selected FROM session').get().selected)
      console.log('迁移完成，当前学习集',state.selected)
    } finally {snapshot.close()}
  } finally {lib.close()}
}
migrate().catch(e=>{console.error(e.message);process.exitCode=1})
