const fs=require('node:fs/promises')
const path=require('node:path')
const esbuild=require('esbuild')
const {readTeamSettings}=require('../server/local-settings.cjs')
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml'}

async function build() {
  const assets={}
  // Only embed assets reachable from this build's HTML, CSS and JS, even after repeated builds.
  const names=new Set(await fs.readdir('dist/client'))
  const pending=['index.html']
  while(pending.length) {
    const name=pending.pop()
    if(assets['/web/'+name]) continue
    const bytes=await fs.readFile(path.join('dist/client',name))
    const type=types[path.extname(name)]
    if(!type) continue
    assets['/web/'+name]={type,body:bytes.toString('base64')}
    if(type.startsWith('text/')) {
      const contents=bytes.toString('utf8')
      for (const other of names) if(other!==name && types[path.extname(other)] && contents.includes(other)) pending.push(other)
    }
  }
  await esbuild.build({entryPoints:['server/worker.mjs'],bundle:true,format:'esm',platform:'browser',
    define:{__RECEIPT_TEAM_MEMBERS__:JSON.stringify(readTeamSettings())},
    target:'es2022',outfile:'dist/server/index.js',plugins:[{name:'receipt-assets',setup(build){
      build.onResolve({filter:/^receipt-build-assets$/},()=>({path:'assets',namespace:'receipt'}))
      build.onLoad({filter:/.*/,namespace:'receipt'},()=>({contents:JSON.stringify(assets),loader:'json'}))
    }}]})
  await fs.cp('drizzle','dist/.openai/drizzle',{recursive:true})
  try { await fs.copyFile('.openai/hosting.json','dist/.openai/hosting.json') }
  catch(error) { if(error.code!=='ENOENT') throw error }
  console.log('Sites Worker built:',Object.keys(assets).length,'client assets')
}
build().catch(err=>{console.error(err);process.exitCode=1})
