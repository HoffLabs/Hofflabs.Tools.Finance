import { COINBASE_ADVANCED_US_INTRO, DEFAULT_PAPER_BALANCE_MICROS } from './defaults'
import { TradingError } from './errors'
import { TRADING_SCHEMA_SQL } from './schema'
import type { Sql, SqlParam, SqlStatement } from './sql'
import type {
  AccountState,
  BookState,
  Clock,
  FillRecord,
  OrderRecord,
  Position,
  RestingOrder,
  TradingMode,
  TradingSettings,
} from './types'

export interface LoadedTrading {
  settings: TradingSettings
  paperAccountId: string
  liveAccountId: string
  paper: BookState
  live: BookState
  fills: { paper: FillRecord[]; live: FillRecord[] }
}

interface SettingsRow {
  starting_balance_micros: string | number
  maker_fee_bps: number | string
  taker_fee_bps: number | string
  slippage_bps: number | string
  paper_enabled: number | string | boolean
  live_enabled: number | string | boolean
  live_armed: number | string | boolean
  ai_enabled: number | string | boolean
  ai_base_url: string | null
  ai_model: string | null
  ai_api_key: string | null
}

interface AccountRow {
  id: string
  mode: TradingMode
  cash_micros: string | number
  starting_balance_micros: string | number
  realized_pnl_micros: string | number
  total_fees_micros: string | number
}

interface PositionRow {
  symbol: string
  qty_micros: string | number
  total_cost_micros: string | number
}

interface OrderRow {
  id: string
  mode: TradingMode
  symbol: string
  side: 'buy' | 'sell'
  order_type: 'market' | 'limit'
  qty_micros: string | number
  limit_price_micros: string | number | null
  maker_fee_bps: number | string
  reserved_cost_micros: string | number
  status: 'open' | 'filled' | 'cancelled'
  created_at: string
  updated_at: string
}

interface FillRow {
  id: string
  order_id: string
  mode: TradingMode
  symbol: string
  side: 'buy' | 'sell'
  order_type: 'market' | 'limit'
  liquidity: 'maker' | 'taker'
  qty_micros: string | number
  fill_price_micros: string | number
  gross_micros: string | number
  fee_micros: string | number
  fee_bps: number | string
  slippage_micros: string | number
  slippage_bps: number | string
  net_micros: string | number
  realized_pnl_micros: string | number
  created_at: string
}

function asMicros(value: unknown, label: string): bigint {
  if (typeof value === 'bigint') return value
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value)
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value)
  throw new TradingError('DATA_CORRUPT', `Could not read ${label}.`)
}

function asInt(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(number)) throw new TradingError('DATA_CORRUPT', 'Could not read a trading setting.')
  return number
}

function asFlag(value: unknown): boolean {
  return value === 1 || value === true || value === '1'
}

function microParam(value: bigint): string {
  return value.toString()
}

export async function ensureTradingSchema(sql: Sql): Promise<void> {
  await sql.exec(TRADING_SCHEMA_SQL)
}

function mapSettings(row: SettingsRow): TradingSettings {
  return {
    startingBalanceMicros: asMicros(row.starting_balance_micros, 'starting balance'),
    makerFeeBps: asInt(row.maker_fee_bps),
    takerFeeBps: asInt(row.taker_fee_bps),
    slippageBps: asInt(row.slippage_bps),
    paperEnabled: asFlag(row.paper_enabled),
    liveEnabled: asFlag(row.live_enabled),
    liveArmed: asFlag(row.live_armed),
    aiEnabled: asFlag(row.ai_enabled),
    aiBaseUrl: row.ai_base_url ?? '',
    aiModel: row.ai_model ?? '',
    aiApiKey: row.ai_api_key ?? '',
  }
}

function emptyAccount(starting: bigint): AccountState {
  return {
    cashMicros: starting,
    startingBalanceMicros: starting,
    realizedPnlMicros: 0n,
    totalFeesMicros: 0n,
    positions: [],
  }
}

function bookFrom(mode: TradingMode, settings: TradingSettings, account: AccountState, openOrders: RestingOrder[]): BookState {
  return {
    mode,
    enabled: mode === 'paper' ? settings.paperEnabled : settings.liveEnabled,
    armed: mode === 'live' ? settings.liveArmed : false,
    account,
    openOrders,
  }
}

function mapOrder(row: OrderRow): OrderRecord {
  return {
    id: row.id,
    mode: row.mode,
    symbol: row.symbol,
    side: row.side,
    orderType: row.order_type,
    qtyMicros: asMicros(row.qty_micros, 'order quantity'),
    limitPriceMicros: row.limit_price_micros == null ? null : asMicros(row.limit_price_micros, 'limit price'),
    makerFeeBps: asInt(row.maker_fee_bps),
    reservedCostMicros: asMicros(row.reserved_cost_micros, 'reserved cost'),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapFill(row: FillRow): FillRecord {
  return {
    id: row.id,
    orderId: row.order_id,
    mode: row.mode,
    symbol: row.symbol,
    side: row.side,
    orderType: row.order_type,
    liquidity: row.liquidity,
    qtyMicros: asMicros(row.qty_micros, 'fill quantity'),
    fillPriceMicros: asMicros(row.fill_price_micros, 'fill price'),
    grossMicros: asMicros(row.gross_micros, 'gross'),
    feeMicros: asMicros(row.fee_micros, 'fee'),
    feeBps: asInt(row.fee_bps),
    slippageMicros: asMicros(row.slippage_micros, 'slippage'),
    slippageBps: asInt(row.slippage_bps),
    netMicros: asMicros(row.net_micros, 'net'),
    realizedPnlMicros: asMicros(row.realized_pnl_micros, 'realized P&L'),
    createdAt: row.created_at,
  }
}

function restingFrom(order: OrderRecord): RestingOrder | null {
  if (order.status !== 'open' || order.orderType !== 'limit' || order.limitPriceMicros == null) return null
  return {
    id: order.id,
    symbol: order.symbol,
    side: order.side,
    qtyMicros: order.qtyMicros,
    limitPriceMicros: order.limitPriceMicros,
    makerFeeBps: order.makerFeeBps,
    reservedCostMicros: order.reservedCostMicros,
    createdAt: order.createdAt,
  }
}

export async function loadOrCreateTrading(sql: Sql, userId: string, clock: Clock): Promise<LoadedTrading> {
  await ensureTradingSchema(sql)
  let settingsRow = await sql.get<SettingsRow>(
    `SELECT starting_balance_micros, maker_fee_bps, taker_fee_bps, slippage_bps,
            paper_enabled, live_enabled, live_armed, ai_enabled, ai_base_url, ai_model, ai_api_key
     FROM trading_settings WHERE user_id = ?`,
    [userId],
  )
  if (!settingsRow) {
    const now = clock.now()
    const paperId = clock.nextId()
    const liveId = clock.nextId()
    await sql.batch([
      {
        sql: `INSERT INTO trading_settings (
                user_id, starting_balance_micros, maker_fee_bps, taker_fee_bps, slippage_bps,
                paper_enabled, live_enabled, live_armed, ai_enabled, ai_base_url, ai_model, ai_api_key,
                created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, 1, 0, 0, 0, '', '', '', ?, ?)`,
        params: [
          userId,
          microParam(DEFAULT_PAPER_BALANCE_MICROS),
          COINBASE_ADVANCED_US_INTRO.makerFeeBps,
          COINBASE_ADVANCED_US_INTRO.takerFeeBps,
          COINBASE_ADVANCED_US_INTRO.slippageBps,
          now,
          now,
        ],
      },
      accountInsert(paperId, userId, 'paper', DEFAULT_PAPER_BALANCE_MICROS, now),
      accountInsert(liveId, userId, 'live', 0n, now),
    ])
    settingsRow = await sql.get<SettingsRow>(
      `SELECT starting_balance_micros, maker_fee_bps, taker_fee_bps, slippage_bps,
              paper_enabled, live_enabled, live_armed, ai_enabled, ai_base_url, ai_model, ai_api_key
       FROM trading_settings WHERE user_id = ?`,
      [userId],
    )
  }
  if (!settingsRow) throw new TradingError('DATA_CORRUPT', 'Trading settings could not be created.')

  const settings = mapSettings(settingsRow)
  const accounts = await sql.all<AccountRow>(
    `SELECT id, mode, cash_micros, starting_balance_micros, realized_pnl_micros, total_fees_micros
     FROM trading_accounts WHERE user_id = ?`,
    [userId],
  )
  const paperAccount = accounts.find(account => account.mode === 'paper')
  const liveAccount = accounts.find(account => account.mode === 'live')
  if (!paperAccount || !liveAccount) {
    throw new TradingError('DATA_CORRUPT', 'Trading accounts are missing.')
  }

  const positions = await sql.all<PositionRow & { mode: TradingMode }>(
    `SELECT mode, symbol, qty_micros, total_cost_micros FROM trading_positions WHERE user_id = ?`,
    [userId],
  )
  const orders = await sql.all<OrderRow>(
    `SELECT id, mode, symbol, side, order_type, qty_micros, limit_price_micros, maker_fee_bps,
            reserved_cost_micros, status, created_at, updated_at
     FROM trading_orders WHERE user_id = ? AND status = 'open' ORDER BY created_at ASC`,
    [userId],
  )
  const fillSql = `SELECT id, order_id, mode, symbol, side, order_type, liquidity, qty_micros, fill_price_micros,
            gross_micros, fee_micros, fee_bps, slippage_micros, slippage_bps, net_micros,
            realized_pnl_micros, created_at
     FROM trading_fills WHERE user_id = ? AND mode = ? ORDER BY created_at DESC LIMIT 200`
  const paperFills = await sql.all<FillRow>(fillSql, [userId, 'paper'])
  const liveFills = await sql.all<FillRow>(fillSql, [userId, 'live'])

  const toPositions = (mode: TradingMode): Position[] => positions
    .filter(position => position.mode === mode)
    .map(position => ({
      symbol: position.symbol,
      qtyMicros: asMicros(position.qty_micros, 'position quantity'),
      totalCostMicros: asMicros(position.total_cost_micros, 'position cost'),
    }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol))

  const toOpen = (mode: TradingMode): RestingOrder[] => orders
    .filter(order => order.mode === mode)
    .map(mapOrder)
    .map(restingFrom)
    .filter((order): order is RestingOrder => order != null)

  const toAccount = (row: AccountRow, positionsForMode: Position[]): AccountState => ({
    cashMicros: asMicros(row.cash_micros, 'cash'),
    startingBalanceMicros: asMicros(row.starting_balance_micros, 'baseline'),
    realizedPnlMicros: asMicros(row.realized_pnl_micros, 'realized P&L'),
    totalFeesMicros: asMicros(row.total_fees_micros, 'fees'),
    positions: positionsForMode,
  })

  const paperPositions = toPositions('paper')
  const livePositions = toPositions('live')
  return {
    settings,
    paperAccountId: paperAccount.id,
    liveAccountId: liveAccount.id,
    paper: bookFrom('paper', settings, toAccount(paperAccount, paperPositions), toOpen('paper')),
    live: bookFrom('live', settings, toAccount(liveAccount, livePositions), toOpen('live')),
    fills: {
      paper: paperFills.map(mapFill),
      live: liveFills.map(mapFill),
    },
  }
}

function accountInsert(id: string, userId: string, mode: TradingMode, starting: bigint, now: string): SqlStatement {
  return {
    sql: `INSERT INTO trading_accounts (
            id, user_id, mode, cash_micros, starting_balance_micros, realized_pnl_micros, total_fees_micros, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, '0', '0', ?, ?)`,
    params: [id, userId, mode, microParam(starting), microParam(starting), now, now],
  }
}

export async function saveSettings(sql: Sql, userId: string, settings: TradingSettings, now: string): Promise<void> {
  await sql.batch([{
    sql: `UPDATE trading_settings SET
            starting_balance_micros = ?, maker_fee_bps = ?, taker_fee_bps = ?, slippage_bps = ?,
            paper_enabled = ?, live_enabled = ?, live_armed = ?, ai_enabled = ?,
            ai_base_url = ?, ai_model = ?, ai_api_key = ?, updated_at = ?
          WHERE user_id = ?`,
    params: [
      microParam(settings.startingBalanceMicros),
      settings.makerFeeBps,
      settings.takerFeeBps,
      settings.slippageBps,
      settings.paperEnabled ? 1 : 0,
      settings.liveEnabled ? 1 : 0,
      settings.liveArmed ? 1 : 0,
      settings.aiEnabled ? 1 : 0,
      settings.aiBaseUrl,
      settings.aiModel,
      settings.aiApiKey,
      now,
      userId,
    ],
  }])
}

export async function persistBook(
  sql: Sql,
  userId: string,
  accountId: string,
  book: BookState,
  orders: OrderRecord[],
  fills: FillRecord[],
  clock: Clock,
  wipeHistory = false,
): Promise<void> {
  const now = clock.now()
  const statements: SqlStatement[] = []
  if (wipeHistory) {
    statements.push(
      { sql: `DELETE FROM trading_fills WHERE user_id = ? AND mode = ?`, params: [userId, book.mode] },
      { sql: `DELETE FROM trading_orders WHERE user_id = ? AND mode = ?`, params: [userId, book.mode] },
    )
  }
  statements.push({
    sql: `UPDATE trading_accounts SET
            cash_micros = ?, starting_balance_micros = ?, realized_pnl_micros = ?, total_fees_micros = ?, updated_at = ?
          WHERE id = ? AND user_id = ? AND mode = ?`,
    params: [
      microParam(book.account.cashMicros),
      microParam(book.account.startingBalanceMicros),
      microParam(book.account.realizedPnlMicros),
      microParam(book.account.totalFeesMicros),
      now,
      accountId,
      userId,
      book.mode,
    ],
  })
  statements.push({ sql: `DELETE FROM trading_positions WHERE user_id = ? AND mode = ?`, params: [userId, book.mode] })
  for (const position of book.account.positions) {
    statements.push({
      sql: `INSERT INTO trading_positions (id, user_id, mode, symbol, qty_micros, total_cost_micros, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      params: [
        clock.nextId(),
        userId,
        book.mode,
        position.symbol,
        microParam(position.qtyMicros),
        microParam(position.totalCostMicros),
        now,
      ],
    })
  }
  for (const order of orders) {
    statements.push({
      sql: `INSERT INTO trading_orders (
              id, user_id, mode, symbol, side, order_type, qty_micros, limit_price_micros,
              maker_fee_bps, reserved_cost_micros, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              status = excluded.status,
              qty_micros = excluded.qty_micros,
              reserved_cost_micros = excluded.reserved_cost_micros,
              updated_at = excluded.updated_at`,
      params: [
        order.id,
        userId,
        book.mode,
        order.symbol,
        order.side,
        order.orderType,
        microParam(order.qtyMicros),
        order.limitPriceMicros == null ? null : microParam(order.limitPriceMicros),
        order.makerFeeBps,
        microParam(order.reservedCostMicros),
        order.status,
        order.createdAt,
        order.updatedAt,
      ],
    })
  }
  for (const fill of fills) {
    statements.push({
      sql: `INSERT INTO trading_fills (
              id, order_id, user_id, mode, symbol, side, order_type, liquidity, qty_micros, fill_price_micros,
              gross_micros, fee_micros, fee_bps, slippage_micros, slippage_bps, net_micros, realized_pnl_micros, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: fillParams(userId, fill),
    })
  }
  await sql.batch(statements)
}

function fillParams(userId: string, fill: FillRecord): SqlParam[] {
  return [
    fill.id,
    fill.orderId,
    userId,
    fill.mode,
    fill.symbol,
    fill.side,
    fill.orderType,
    fill.liquidity,
    microParam(fill.qtyMicros),
    microParam(fill.fillPriceMicros),
    microParam(fill.grossMicros),
    microParam(fill.feeMicros),
    fill.feeBps,
    microParam(fill.slippageMicros),
    fill.slippageBps,
    microParam(fill.netMicros),
    microParam(fill.realizedPnlMicros),
    fill.createdAt,
  ]
}

export function deleteUserTradingStatements(userId: string): SqlStatement[] {
  return [
    { sql: `DELETE FROM trading_fills WHERE user_id = ?`, params: [userId] },
    { sql: `DELETE FROM trading_orders WHERE user_id = ?`, params: [userId] },
    { sql: `DELETE FROM trading_positions WHERE user_id = ?`, params: [userId] },
    { sql: `DELETE FROM trading_accounts WHERE user_id = ?`, params: [userId] },
    { sql: `DELETE FROM trading_settings WHERE user_id = ?`, params: [userId] },
  ]
}
