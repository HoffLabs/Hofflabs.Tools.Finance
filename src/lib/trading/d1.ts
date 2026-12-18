import type { D1Database } from '@cloudflare/workers-types'
import { splitSqlStatements } from './schema'
import type { Sql, SqlStatement } from './sql'

export function createD1Sql(db: D1Database): Sql {
  return {
    async exec(sqlText: string) {
      for (const statement of splitSqlStatements(sqlText)) {
        await db.prepare(statement).run()
      }
    },
    async all<T>(sqlText: string, params: SqlStatement['params'] = []) {
      const result = await db.prepare(sqlText).bind(...params).all<T>()
      return result.results ?? []
    },
    async get<T>(sqlText: string, params: SqlStatement['params'] = []) {
      const row = await db.prepare(sqlText).bind(...params).first<T>()
      return row ?? undefined
    },
    async batch(statements: SqlStatement[]) {
      if (statements.length === 0) return
      await db.batch(statements.map(statement => db.prepare(statement.sql).bind(...statement.params)))
    },
  }
}
