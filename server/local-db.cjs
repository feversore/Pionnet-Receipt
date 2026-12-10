// Local-only D1 adapter. SQL and constraint behavior are shared with the hosted Worker.
const fs = require('node:fs')
const path = require('node:path')
const initSql = require('sql.js')

const employeeDatabaseFile = path.join(__dirname,'../.local-employees.sqlite')

async function openLocalDatabase(file) {
  const SQL = await initSql()
  function load() {
    const db = new SQL.Database(file && fs.existsSync(file) ? fs.readFileSync(file) : undefined)
    db.exec(fs.readFileSync(path.join(__dirname,'schema.sql'),'utf8'))
    return db
  }
  let sqlite=load()
  function persist() {
    if (!file) return
    try {
      fs.writeFileSync(file+'.tmp',sqlite.export(),{mode:0o600})
      fs.renameSync(file+'.tmp',file)
    } catch(error) {
      sqlite.close()
      sqlite=load()
      throw error
    }
  }
  function prepare(sql, params=[]) {
    function execute(read) {
      const statement = sqlite.prepare(sql)
      try {
        statement.bind(params)
        const rows = []
        while (statement.step()) if (read) rows.push(statement.getAsObject())
        return read ? rows : {meta:{changes:sqlite.getRowsModified()}}
      } finally { statement.free() }
    }
    return {
      bind: (...values)=>prepare(sql,values),
      run: ()=>{
        const result=execute(false)
        if(result.meta.changes)persist()
        return Promise.resolve(result)
      },
      first: ()=>Promise.resolve(execute(true)[0] || null),
      all: ()=>Promise.resolve({results:execute(true)}),
      execute
    }
  }
  return {
    prepare,
    async batch(items) {
      sqlite.exec('BEGIN')
      let results
      try {
        results=items.map(item=>item.execute(false))
        sqlite.exec('COMMIT')
      } catch (error) { sqlite.exec('ROLLBACK'); throw error }
      persist()
      return results
    }
  }
}
module.exports = { openLocalDatabase, employeeDatabaseFile }
