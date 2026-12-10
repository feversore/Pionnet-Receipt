const reply = (value,status=200) => Response.json(value,{status,headers:{'cache-control':'no-store'}})

export async function initializeHostedRegistration(db,admin) {
  const done="SELECT 1 FROM web_receipt_state WHERE owner='system' AND kind='migration' AND id='employee-registration'"
  if(await db.prepare(done).first())return
  if(typeof admin!=='string' || !/^[-A-Za-z0-9_]{1,40}$/.test(admin))throw Error('최초 관리자 설정을 확인해 주세요.')
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO employee_registration(employee) SELECT DISTINCT employee FROM device_request WHERE approved=1 AND NOT EXISTS ('+done+')'),
    db.prepare('INSERT INTO employee_registration(employee,is_admin) SELECT ?,1 WHERE NOT EXISTS (SELECT 1 FROM employee_registration WHERE is_admin=1) ON CONFLICT(employee) DO UPDATE SET is_admin=1').bind(admin),
    db.prepare("INSERT OR IGNORE INTO web_receipt_state(owner,kind,id,revision,data) VALUES('system','migration','employee-registration',1,'{}')")
  ])
}

export function registration(db, employee) {
  return db.prepare('SELECT is_admin FROM employee_registration WHERE employee=?').bind(employee).first()
}

export function isAdministrator(entry, request, env) {
  return entry?.is_admin === 1 && Boolean(env.localLogin || (
    env.RECEIPT_OWNER_SITE_SUBJECT &&
    request.headers.get('oai-authenticated-user-id') === env.RECEIPT_OWNER_SITE_SUBJECT
  ))
}

export async function manageEmployees(db, admin, input) {
  if (!admin) return reply({message:'관리자만 접근할 수 있습니다.'},403)
  if (input.action === 'list') {
    const rows = await db.prepare('SELECT employee FROM employee_registration WHERE is_admin=0 ORDER BY employee').all()
    return reply({users:rows.results.map(row=>row.employee)})
  }
  const employee = typeof input.employee === 'string' ? input.employee.trim() : ''
  if (!/^[-A-Za-z0-9_]{1,40}$/.test(employee)) return reply({message:'회사 아이디를 확인해 주세요.'},400)
  if (input.action === 'revoke') {
    const result = await db.prepare('DELETE FROM employee_registration WHERE employee=? AND is_admin=0').bind(employee).run()
    return result.meta.changes ? reply({ok:true}) : reply({message:'해제할 직원을 찾을 수 없습니다.'},404)
  }
  if (input.action !== 'approve') return reply({message:'요청을 확인해 주세요.'},400)
  if ((await registration(db,employee))?.is_admin) return reply({message:'최초 관리자로 등록된 아이디입니다.'},400)
  await db.prepare('INSERT INTO employee_registration(employee) VALUES(?) ON CONFLICT(employee) DO NOTHING').bind(employee).run()
  return reply({ok:true})
}
