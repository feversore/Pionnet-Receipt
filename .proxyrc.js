const path = require('node:path')
const serveStatic = require('serve-static')

module.exports = function configureDevServer(app) {
  app.use('/api/web',require('./server/local-api.cjs'))
  app.use('/__parcel_source_root/coding-list', serveStatic(path.join(__dirname,'coding-list'),{fallthrough:false}))
  app.use('/__parcel_source_root',(request,response)=>response.writeHead(404).end())
  app.use((request,response,next)=>{
    if(['/web','/web/','/web/index.html'].includes(request.url.split('?')[0]))request.url='/index.html'
    next()
  })
  app.use('/coding-list', serveStatic(path.join(__dirname, 'coding-list'), {
    fallthrough: false
  }))
}
