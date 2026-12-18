import { TradingError } from './errors'
import { divRound, MICROS } from './money'
import type { AccountState, BookState, FillEconomics, Position, RestingOrder } from './types'

export function reservedBuyMicros(orders: readonly RestingOrder[], ignoreOrderId?: string): bigint {
  let reserved = 0n
  for (const order of orders) {
    if (order.id === ignoreOrderId || order.side !== 'buy') continue
    reserved += order.reservedCostMicros
  }
  return reserved
}

export function reservedSellQty(orders: readonly RestingOrder[], symbol: string, ignoreOrderId?: string): bigint {
  let reserved = 0n
  for (const order of orders) {
    if (order.id === ignoreOrderId || order.side !== 'sell' || order.symbol !== symbol) continue
    reserved += order.qtyMicros
  }
  return reserved
}

export function availableCash(book: BookState, ignoreOrderId?: string): bigint {
  return book.account.cashMicros - reservedBuyMicros(book.openOrders, ignoreOrderId)
}

export function availableQuantity(book: BookState, symbol: string, ignoreOrderId?: string): bigint {
  const position = book.account.positions.find(item => item.symbol === symbol)
  const held = position?.qtyMicros ?? 0n
  return held - reservedSellQty(book.openOrders, symbol, ignoreOrderId)
}

export function assertBuyCash(book: BookState, costMicros: bigint, ignoreOrderId?: string): void {
  if (availableCash(book, ignoreOrderId) < costMicros) {
    throw new TradingError('INSUFFICIENT_CASH', 'Not enough available cash after open-order reserves and fees.')
  }
}

export function assertSellQuantity(book: BookState, symbol: string, quantityMicros: bigint, ignoreOrderId?: string): void {
  if (availableQuantity(book, symbol, ignoreOrderId) < quantityMicros) {
    throw new TradingError('INSUFFICIENT_POSITION', 'Not enough of that asset is available to sell. Spot paper trading does not short.')
  }
}

function withPosition(positions: readonly Position[], symbol: string, qtyMicros: bigint, totalCostMicros: bigint): Position[] {
  const next = positions.filter(position => position.symbol !== symbol)
  if (qtyMicros > 0n) {
    next.push({ symbol, qtyMicros, totalCostMicros })
  }
  next.sort((a, b) => a.symbol.localeCompare(b.symbol))
  return next
}

export function applyFill(account: AccountState, symbol: string, economics: FillEconomics): { account: AccountState; realizedPnlMicros: bigint } {
  if (economics.side === 'buy') {
    const cost = economics.grossMicros + economics.feeMicros
    if (account.cashMicros < cost) {
      throw new TradingError('INSUFFICIENT_CASH', 'Not enough cash to pay for this fill and its fee.')
    }
    const existing = account.positions.find(position => position.symbol === symbol)
    const qty = (existing?.qtyMicros ?? 0n) + economics.quantityMicros
    const totalCost = (existing?.totalCostMicros ?? 0n) + cost
    return {
      realizedPnlMicros: 0n,
      account: {
        ...account,
        cashMicros: account.cashMicros - cost,
        totalFeesMicros: account.totalFeesMicros + economics.feeMicros,
        positions: withPosition(account.positions, symbol, qty, totalCost),
      },
    }
  }

  const existing = account.positions.find(position => position.symbol === symbol)
  if (!existing || existing.qtyMicros < economics.quantityMicros) {
    throw new TradingError('INSUFFICIENT_POSITION', 'Not enough of that asset is available to sell. Spot paper trading does not short.')
  }
  let costRemoved = economics.quantityMicros === existing.qtyMicros
    ? existing.totalCostMicros
    : divRound(existing.totalCostMicros * economics.quantityMicros, existing.qtyMicros)
  if (costRemoved > existing.totalCostMicros) costRemoved = existing.totalCostMicros
  const proceeds = economics.grossMicros - economics.feeMicros
  const realized = proceeds - costRemoved
  return {
    realizedPnlMicros: realized,
    account: {
      ...account,
      cashMicros: account.cashMicros + proceeds,
      realizedPnlMicros: account.realizedPnlMicros + realized,
      totalFeesMicros: account.totalFeesMicros + economics.feeMicros,
      positions: withPosition(
        account.positions,
        symbol,
        existing.qtyMicros - economics.quantityMicros,
        existing.totalCostMicros - costRemoved,
      ),
    },
  }
}

export function averageCostMicros(position: Position): bigint {
  if (position.qtyMicros <= 0n) return 0n
  return divRound(position.totalCostMicros * MICROS, position.qtyMicros)
}

export function marketValueMicros(position: Position, markMicros: bigint): bigint {
  return divRound(position.qtyMicros * markMicros, MICROS)
}

export interface Valuation {
  equityMicros: bigint
  unrealizedPnlMicros: bigint
  partial: boolean
}

export function valueAccount(account: AccountState, marks: ReadonlyMap<string, bigint | null>): Valuation {
  let equity = account.cashMicros
  let unrealized = 0n
  let partial = false
  for (const position of account.positions) {
    const mark = marks.get(position.symbol)
    if (mark == null || mark <= 0n) {
      partial = true
      continue
    }
    const value = marketValueMicros(position, mark)
    equity += value
    unrealized += value - position.totalCostMicros
  }
  return { equityMicros: equity, unrealizedPnlMicros: unrealized, partial }
}
