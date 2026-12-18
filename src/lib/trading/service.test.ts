import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { CoinbaseAdvancedTradeBroker, type BrokerDecision } from './broker'
import { TradingError } from './errors'
import { decimalToMicros } from './money'
import { splitSqlStatements, TRADING_SCHEMA_SQL } from './schema'
import {
  adviseOnTrading,
  getTradingState,
  placeTradingOrder,
  resetPaperTrading,
  updateTradingEngine,
  updateTradingSettings,
  type TradingServices,
} from './service'
import type { Sql, SqlStatement } from './sql'
import type { Quote } from './types'

class PermissiveBroker extends CoinbaseAdvancedTradeBroker {
  override get configured() { return true }
  override get implemented() { return true }
  protected override transmit(): BrokerDecision {
    return { ok: true, execution: 'simulate' }
  }
}

function sqlite(db: DatabaseSync): Sql {
  return {
    async exec(sqlText) {
      db.exec(sqlText)
    },
    async all<T>(sqlText: string, params: SqlStatement['params'] = []) {
      return db.prepare(sqlText).all(...params) as T[]
    },
    async get<T>(sqlText: string, params: SqlStatement['params'] = []) {
      const row = db.prepare(sqlText).get(...params) as T | undefined
      return row ?? undefined
    },
    async batch(statements) {
      db.exec('BEGIN')
      try {
        for (const statement of statements) {
          db.prepare(statement.sql).run(...statement.params)
        }
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
  }
}

function createDb(): Sql {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec(readFileSync('migrations/0001_initial.sql', 'utf8'))
  db.exec(TRADING_SCHEMA_SQL)
  db.prepare(
    `INSERT INTO users (id, account_hash, hash_version, encryption_key, two_factor_enabled, created_at, updated_at)
     VALUES ('user-1', 'hash', 1, 'key', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
  ).run()
  return sqlite(db)
}

function services(options: { price?: string; broker?: CoinbaseAdvancedTradeBroker; stale?: boolean } = {}): TradingServices & { price: string } {
  let id = 0
  let tick = 0
  const base = Date.parse('2026-01-01T00:00:00.000Z')
  const state = { price: options.price ?? '100' }
  const api: TradingServices & { price: string } = {
    get price() { return state.price },
    set price(value: string) { state.price = value },
    now: () => new Date(base + (++tick)).toISOString(),
    nextId: () => `id-${++id}`,
    broker: options.broker ?? new CoinbaseAdvancedTradeBroker(),
    async fetchQuote(symbol: string): Promise<Quote> {
      const px = decimalToMicros(state.price, 'strict8')
      return {
        symbol,
        bidMicros: px,
        askMicros: px,
        lastMicros: px,
        source: 'test',
        fetchedAt: new Date(base).toISOString(),
        stale: options.stale ?? false,
      }
    },
  }
  return api
}

function cash(sql: Sql, mode: string): Promise<string> {
  return sql.get<{ cash_micros: string }>(
    `SELECT cash_micros FROM trading_accounts WHERE user_id = 'user-1' AND mode = ?`,
    [mode],
  ).then(row => String(row?.cash_micros))
}

async function fundLive(sql: Sql) {
  await sql.batch([{
    sql: `UPDATE trading_accounts
            SET cash_micros = '1000000000000', starting_balance_micros = '1000000000000'
          WHERE user_id = 'user-1' AND mode = 'live'`,
    params: [],
  }])
}

test('trading migration matches the runtime schema and applies statement by statement', () => {
  const disk = readFileSync('migrations/0002_trading.sql', 'utf8')
  assert.equal(disk.trim(), TRADING_SCHEMA_SQL.trim())
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync('migrations/0001_initial.sql', 'utf8'))
  for (const statement of splitSqlStatements(TRADING_SCHEMA_SQL)) db.exec(statement)
  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'trading_%' ORDER BY name`).all() as Array<{ name: string }>
  assert.deepEqual(tables.map(table => table.name), [
    'trading_accounts',
    'trading_fills',
    'trading_orders',
    'trading_positions',
    'trading_settings',
  ])
})

test('paper is the default ledger and a paper fill does not touch live', async () => {
  const sql = createDb()
  const svc = services()
  const state = await getTradingState(sql, 'user-1', svc)
  assert.equal(state.defaultMode, 'paper')
  assert.equal(state.engines.paper.enabled, true)
  assert.equal(state.engines.paper.canTrade, true)
  assert.equal(state.engines.live.enabled, false)
  assert.equal(state.engines.live.canTrade, false)
  assert.match(state.engines.live.blockReason ?? '', /disabled/i)
  assert.equal(state.portfolios.paper.cash.display, '$10,000.00')
  assert.equal(state.portfolios.live.cash.display, '$0.00')
  assert.equal(state.settings.makerFeePercent, '0.50')
  assert.equal(state.settings.takerFeePercent, '0.90')
  assert.equal(state.settings.slippageBps, '5')

  const placed = await placeTradingOrder(sql, 'user-1', {
    mode: 'paper',
    symbol: 'btc-usd',
    side: 'buy',
    orderType: 'market',
    quantity: '1',
  }, svc)
  assert.equal(placed.mode, 'paper')
  assert.equal(placed.fill?.liquidity, 'taker')
  assert.equal(placed.fill?.fee.display, '$0.90')
  assert.notEqual(await cash(sql, 'paper'), '1000000000000')
  assert.equal(await cash(sql, 'live'), '0')
  const fills = await sql.get<{ n: number }>(`SELECT COUNT(*) AS n FROM trading_fills WHERE mode = 'live'`)
  assert.equal(Number(fills?.n), 0)
})

test('live confirmation cannot place an order on the production broker', async () => {
  const sql = createDb()
  const svc = services()
  await updateTradingEngine(sql, 'user-1', { mode: 'live', enabled: true, confirmationPhrase: 'ENABLE LIVE TRADING' }, svc)
  await updateTradingEngine(sql, 'user-1', { mode: 'live', armed: true, confirmationPhrase: 'ARM LIVE TRADING' }, svc)
  const before = await cash(sql, 'paper')
  await assert.rejects(
    () => placeTradingOrder(sql, 'user-1', {
      mode: 'live',
      symbol: 'BTC-USD',
      side: 'buy',
      orderType: 'market',
      quantity: '1',
      confirmationPhrase: 'PLACE LIVE ORDER',
    }, svc),
    (error: unknown) => error instanceof TradingError && error.code === 'LIVE_UNCONFIGURED',
  )
  assert.equal(await cash(sql, 'paper'), before)
  assert.equal(await cash(sql, 'live'), '0')
})

test('paper and live can run together, and reset clears only paper', async () => {
  const sql = createDb()
  const svc = services({ broker: new PermissiveBroker() })
  await updateTradingEngine(sql, 'user-1', { mode: 'live', enabled: true, confirmationPhrase: 'ENABLE LIVE TRADING' }, svc)
  await updateTradingEngine(sql, 'user-1', { mode: 'live', armed: true, confirmationPhrase: 'ARM LIVE TRADING' }, svc)
  await fundLive(sql)
  await placeTradingOrder(sql, 'user-1', { mode: 'paper', symbol: 'BTC-USD', side: 'buy', orderType: 'market', quantity: '1' }, svc)
  await placeTradingOrder(sql, 'user-1', {
    mode: 'live',
    symbol: 'ETH-USD',
    side: 'buy',
    orderType: 'market',
    quantity: '2',
    confirmationPhrase: 'PLACE LIVE ORDER',
  }, svc)
  const liveCash = await cash(sql, 'live')
  assert.notEqual(liveCash, '0')
  await resetPaperTrading(sql, 'user-1', 'RESET PAPER ACCOUNT', svc)
  assert.equal(await cash(sql, 'paper'), '1000000000000')
  assert.equal(await cash(sql, 'live'), liveCash)
  const counts = await sql.all<{ mode: string; n: number }>(`SELECT mode, COUNT(*) AS n FROM trading_fills GROUP BY mode`)
  assert.deepEqual(counts.map(row => ({ mode: row.mode, n: Number(row.n) })), [{ mode: 'live', n: 1 }])
  const positions = await sql.all<{ mode: string }>(`SELECT mode FROM trading_positions ORDER BY mode`)
  assert.deepEqual(positions.map(row => row.mode), ['live'])
})

test('only paper resting orders settle when both engines have open limits', async () => {
  const sql = createDb()
  const svc = services({ price: '100', broker: new PermissiveBroker() })
  await updateTradingEngine(sql, 'user-1', { mode: 'live', enabled: true, confirmationPhrase: 'ENABLE LIVE TRADING' }, svc)
  await updateTradingEngine(sql, 'user-1', { mode: 'live', armed: true, confirmationPhrase: 'ARM LIVE TRADING' }, svc)
  await fundLive(sql)
  await placeTradingOrder(sql, 'user-1', {
    mode: 'paper', symbol: 'BTC-USD', side: 'buy', orderType: 'limit', quantity: '1', limitPrice: '90',
  }, svc)
  await placeTradingOrder(sql, 'user-1', {
    mode: 'live', symbol: 'BTC-USD', side: 'buy', orderType: 'limit', quantity: '1', limitPrice: '90', confirmationPhrase: 'PLACE LIVE ORDER',
  }, svc)
  svc.price = '89'
  const state = await getTradingState(sql, 'user-1', svc)
  assert.equal(state.portfolios.paper.openOrders.length, 0)
  assert.equal(state.ledger.paper.length, 1)
  assert.equal(state.ledger.paper[0].liquidity, 'maker')
  assert.equal(state.ledger.paper[0].feePercent, '0.50')
  assert.equal(state.portfolios.live.openOrders.length, 1)
  assert.equal(state.ledger.live.length, 0)
})

test('concurrent paper orders cannot spend the same cash twice', async () => {
  const sql = createDb()
  const svc = services()
  const results = await Promise.allSettled([
    placeTradingOrder(sql, 'user-1', { mode: 'paper', symbol: 'BTC-USD', side: 'buy', orderType: 'market', notional: '6000' }, svc),
    placeTradingOrder(sql, 'user-1', { mode: 'paper', symbol: 'ETH-USD', side: 'buy', orderType: 'market', notional: '6000' }, svc),
  ])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  const rejected = results.find(result => result.status === 'rejected')
  assert.equal(rejected?.status, 'rejected')
  if (rejected?.status === 'rejected') {
    assert.ok(rejected.reason instanceof TradingError)
    assert.equal(rejected.reason.code, 'INSUFFICIENT_CASH')
  }
  const remaining = BigInt(await cash(sql, 'paper'))
  assert.ok(remaining > 0n)
  const fills = await sql.get<{ n: number }>(`SELECT COUNT(*) AS n FROM trading_fills`)
  assert.equal(Number(fills?.n), 1)
})

test('the advisor comments without creating an order', async () => {
  const sql = createDb()
  const svc = services()
  svc.fetchImpl = async () => Response.json({ choices: [{ message: { content: 'Fee drag is the whole story here.' } }] })
  await updateTradingSettings(sql, 'user-1', {
    aiEnabled: true,
    aiBaseUrl: 'http://127.0.0.1:11434',
    aiModel: 'qwen4:35b-a3b',
  }, svc)
  const advice = await adviseOnTrading(sql, 'user-1', {
    mode: 'paper',
    kind: 'trade',
    order: { symbol: 'BTC-USD', side: 'buy', orderType: 'market', notional: '100' },
  }, svc)
  assert.equal(advice.executed, false)
  assert.match(advice.disclaimer, /cannot place/i)
  assert.match(advice.commentary, /Fee drag/)
  const fills = await sql.get<{ n: number }>(`SELECT COUNT(*) AS n FROM trading_fills`)
  assert.equal(Number(fills?.n), 0)
  const orders = await sql.get<{ n: number }>(`SELECT COUNT(*) AS n FROM trading_orders`)
  assert.equal(Number(orders?.n), 0)
})
