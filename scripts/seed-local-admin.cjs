const { openLocalDatabase, employeeDatabaseFile } = require('../server/local-db.cjs')

async function seed(employee) {
  if (!employee || !/^[-A-Za-z0-9_]{1,40}$/.test(employee)) throw Error('최초 관리자의 회사 아이디를 입력해 주세요.')
  const db=await openLocalDatabase(employeeDatabaseFile)
  const existing=await db.prepare('SELECT employee FROM employee_registration WHERE is_admin=1').first()
  if (existing && existing.employee!==employee) throw Error('다른 최초 관리자가 이미 등록되어 있습니다.')
  await db.prepare('INSERT INTO employee_registration(employee,is_admin) VALUES(?,1) ON CONFLICT(employee) DO UPDATE SET is_admin=1').bind(employee).run()
  console.log('개발 DB의 최초 관리자 등록을 확인했습니다.')
}
seed(process.argv[2]).catch(error=>{console.error(error.message);process.exitCode=1})
