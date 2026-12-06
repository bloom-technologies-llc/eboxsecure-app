import pg from 'pg'

export interface QueryResult {
  rows: Record<string, unknown>[]
  rowCount: number
  truncated: boolean
}

const MAX_ROWS = 200

export function pgUrl(url: string): string {
  const parsed = new URL(url)
  parsed.searchParams.set('sslmode', 'verify-full')
  return parsed.toString()
}

export function readOnlySql(sql: string): string {
  const text = sql.trim().replace(/;+\s*$/, '')
  if (!/^(select|with)\b/i.test(text)) {
    throw new Error('db: only SELECT or WITH statements are allowed')
  }
  if (text.includes(';')) {
    throw new Error('db: one statement only')
  }
  return text
}

export async function readOnlyQuery(url: string, sql: string, params: unknown[] = []): Promise<QueryResult> {
  const text = readOnlySql(sql)
  const client = new pg.Client({ connectionString: pgUrl(url), statement_timeout: 5000 })
  await client.connect()
  try {
    await client.query('BEGIN READ ONLY')
    const result = await client.query(text, params)
    await client.query('ROLLBACK')
    return {
      rows: result.rows.slice(0, MAX_ROWS),
      rowCount: result.rowCount ?? result.rows.length,
      truncated: result.rows.length > MAX_ROWS
    }
  } finally {
    await client.end()
  }
}
