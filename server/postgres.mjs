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
  const pool=new pg.Pool({connectionString,connectionTimeoutMillis:10000})
  pool.on('error',()=>console.error('PostgreSQL 연결이 끊겼습니다.'))
  try { await pool.query(schema) }
  catch { await pool.end();throw Error('PostgreSQL 연결 주소, DB 권한 및 서비스 상태를 확인하세요.') }
  return receiptDatabase(pool)
}
