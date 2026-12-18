export type SqlParam = string | number | null

export interface SqlStatement {
  sql: string
  params: SqlParam[]
}

export interface Sql {
  exec(sqlText: string): Promise<void>
  all<T>(sqlText: string, params?: SqlParam[]): Promise<T[]>
  get<T>(sqlText: string, params?: SqlParam[]): Promise<T | undefined>
  batch(statements: SqlStatement[]): Promise<void>
}
