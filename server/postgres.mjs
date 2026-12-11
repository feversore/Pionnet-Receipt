import pg from 'pg'

// Expose the small prepared-statement interface used by the shared receipt gateway.
export function receiptDatabase(pool) {
  function prepare(sql, values=[]) {
    let index=0
    const text=sql.replace(/\?/g,()=>'$'+(++index))
    const execute=(client=pool)=>client.query(text,values)
    return {
      bind:(...params)=>prepare(sql,params),
      first:async()=> (await execute()).rows[0] ?? null,
      all:async()=>({results:(await execute()).rows}),
      run:async(client)=>({meta:{changes:(await execute(client)).rowCount}})
    }
  }
  return {
    postgres:true,prepare,
    async ping() {
      await pool.query({text:'SELECT 1',query_timeout:2000})
    },
    async batch(steps) {
      const client=await pool.connect()
      try {
        await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE')
        const results=[]
        for(const step of steps)results.push(await step.run(client))
        await client.query('COMMIT')
        return results
      } catch(error) {
        await client.query('ROLLBACK')
        throw error
      } finally { client.release() }
    }
  }
}

export const schema=`
  CREATE TABLE IF NOT EXISTS web_receipt_state (
    owner text NOT NULL, kind text NOT NULL, id text NOT NULL, revision integer NOT NULL,
    data text NOT NULL, PRIMARY KEY(owner,kind,id)
  );
  CREATE TABLE IF NOT EXISTS claim_lock (month text PRIMARY KEY, job text NOT NULL);
  CREATE TABLE IF NOT EXISTS employee_registration (
    employee text PRIMARY KEY CHECK(employee ~ '^[-A-Za-z0-9_]{1,40}$'),
    is_admin integer NOT NULL DEFAULT 0 CHECK(is_admin IN (0,1))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS employee_single_admin ON employee_registration(is_admin) WHERE is_admin=1;
`

export async function openReceiptDatabase(connectionString) {
  if(!connectionString)throw Error('Cloudtype 환경변수 DATABASE_URL에 PostgreSQL 연결 주소를 설정하세요.')
  try {
    const url=new URL(connectionString)
    if(!['postgres:','postgresql:'].includes(url.protocol) || !url.hostname)throw Error()
  } catch { throw Error('DATABASE_URL 형식을 확인하세요. postgresql:// 로 시작하는 전체 연결 주소가 필요합니다.') }
  const pool=new pg.Pool({connectionString,connectionTimeoutMillis:10000})
  pool.on('error',()=>console.error('PostgreSQL 연결이 끊겼습니다.'))
  let client
  try {
    client=await pool.connect()
    await client.query(schema)
  } catch(error) {
    const stage=client?'테이블 준비':'연결'
    client?.release(true)
    await pool.end()
    const reasons={
      '28P01':'사용자 이름 또는 비밀번호가 일치하지 않습니다.',
      '28000':'DB가 이 사용자의 접속을 허용하지 않았습니다.',
      '3D000':'연결 주소에 지정한 데이터베이스가 존재하지 않습니다.',
      '42501':'DB 사용자의 권한이 부족합니다.',
      ENOTFOUND:'DB 서비스 이름을 찾을 수 없습니다.',
      EAI_AGAIN:'DB 서비스 이름을 조회하지 못했습니다.',
      ECONNREFUSED:'DB가 연결을 거절했습니다. 서비스 상태와 포트를 확인하세요.',
      ETIMEDOUT:'DB 연결 시간이 초과되었습니다.',
      ERR_INVALID_URL:'DATABASE_URL 형식을 확인하세요.'
    }
    // Driver messages can contain connection details. Only report known codes or SQLSTATE.
    const code=Object.hasOwn(reasons,error.code) || /^[0-9A-Z]{5}$/.test(error.code) ? error.code : ''
    throw Error(`PostgreSQL ${stage} 실패${code?' ('+code+')':''}. ${reasons[code] || '같은 시각의 PostgreSQL 서비스 실행 로그를 확인하세요.'}`)
  }
  client.release()
  return receiptDatabase(pool)
}
