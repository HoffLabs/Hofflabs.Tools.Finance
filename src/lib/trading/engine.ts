import { assertBuyCash, assertSellQuantity, applyFill } from './accounting'
import { assertEconomicsConsistent, planOrder, planRestingFill, type OrderPlan } from './fees'
import { TradingError } from './errors'
import { PHRASES } from './defaults'
import type { BrokerDecision, BrokerGateway } from './broker'
import type {
  BookState,
  Clock,
  FeeSchedule,
  FillEconomics,
  FillRecord,
  OrderDraft,
  OrderRecord,
  Quote,
  RestingOrder,
  TradingMode,
} from './types'

export interface EngineResult {
  book: BookState
  order: OrderRecord
  fill: FillRecord | null
}

function liveDecision(book: BookState, phrase: string | undefined, intentReady: () => BrokerDecision): void {
  if (!book.enabled) {
    throw new TradingError('LIVE_DISABLED', 'Live trading is disabled. No order was sent.', 403)
  }
  if (!book.armed) {
    throw new TradingError('LIVE_NOT_ARMED', 'Live trading is not armed. No order was sent.', 403)
  }
  if ((phrase ?? '').trim() !== PHRASES.placeLive) {
    throw new TradingError('LIVE_CONFIRMATION_REQUIRED', `Type ${PHRASES.placeLive} to confirm a live order. No order was sent.`, 403)
  }
  const decision = intentReady()
  if (!decision.ok) {
    throw new TradingError(decision.code, decision.message, 403)
  }
}

function assertTradable(book: BookState, broker: BrokerGateway, phrase: string | undefined, decide: () => BrokerDecision): BrokerDecision | null {
  if (book.mode === 'paper') {
    if (!book.enabled) {
      throw new TradingError('PAPER_DISABLED', 'Paper trading is turned off.')
    }
    return null
  }
  let decision: BrokerDecision | null = null
  liveDecision(book, phrase, () => {
    decision = decide()
    return decision
  })
  return decision
}

function toFill(
  id: string,
  orderId: string,
  mode: TradingMode,
  symbol: string,
  orderType: OrderRecord['orderType'],
  economics: FillEconomics,
  realizedPnlMicros: bigint,
  createdAt: string,
): FillRecord {
  return {
    id,
    orderId,
    mode,
    symbol,
    side: economics.side,
    orderType,
    liquidity: economics.liquidity,
    qtyMicros: economics.quantityMicros,
    fillPriceMicros: economics.fillPriceMicros,
    grossMicros: economics.grossMicros,
    feeMicros: economics.feeMicros,
    feeBps: economics.feeBps,
    slippageMicros: economics.slippageMicros,
    slippageBps: economics.slippageBps,
    netMicros: economics.netMicros,
    realizedPnlMicros,
    createdAt,
  }
}

function applyEconomics(
  book: BookState,
  symbol: string,
  orderType: OrderRecord['orderType'],
  economics: FillEconomics,
  orderFields: Omit<OrderRecord, 'status' | 'updatedAt'> & { updatedAt?: string },
  clock: Clock,
): EngineResult {
  assertEconomicsConsistent(economics)
  const applied = applyFill(book.account, symbol, economics)
  const now = clock.now()
  const order: OrderRecord = { ...orderFields, status: 'filled', updatedAt: now }
  const fill = toFill(clock.nextId(), order.id, book.mode, symbol, orderType, economics, applied.realizedPnlMicros, now)
  return {
    book: { ...book, account: applied.account },
    order,
    fill,
  }
}

export function submitOrder(
  book: BookState,
  order: OrderDraft,
  quote: Quote,
  schedule: FeeSchedule,
  broker: BrokerGateway,
  confirmationPhrase: string | undefined,
  clock: Clock,
): EngineResult {
  if (quote.stale) {
    throw new TradingError('QUOTE_STALE', 'That quote is stale. Refresh the price before placing an order.', 409)
  }
  const plan = planOrder(order, quote, schedule)
  const decision = assertTradable(book, broker, confirmationPhrase, () => broker.authorize({
    mode: 'live',
    symbol: order.symbol,
    side: order.side,
    orderType: order.orderType,
    planned: plan.kind === 'fill' ? plan.economics : null,
  }))

  if (plan.kind === 'rest') {
    if (order.side === 'buy') assertBuyCash(book, plan.resting.reservedCostMicros)
    else assertSellQuantity(book, order.symbol, plan.resting.quantityMicros)
    const now = clock.now()
    const id = clock.nextId()
    const resting: RestingOrder = {
      id,
      symbol: order.symbol,
      side: order.side,
      qtyMicros: plan.resting.quantityMicros,
      limitPriceMicros: plan.resting.limitPriceMicros,
      makerFeeBps: plan.resting.makerFeeBps,
      reservedCostMicros: plan.resting.reservedCostMicros,
      createdAt: now,
    }
    const record: OrderRecord = {
      id,
      mode: book.mode,
      symbol: order.symbol,
      side: order.side,
      orderType: 'limit',
      qtyMicros: resting.qtyMicros,
      limitPriceMicros: resting.limitPriceMicros,
      makerFeeBps: resting.makerFeeBps,
      reservedCostMicros: resting.reservedCostMicros,
      status: 'open',
      createdAt: now,
      updatedAt: now,
    }
    return {
      book: { ...book, openOrders: [...book.openOrders, resting] },
      order: record,
      fill: null,
    }
  }

  const economics = decision && decision.ok && decision.execution === 'reported'
    ? decision.economics
    : plan.economics
  if (economics.side !== order.side) {
    throw new TradingError('BROKER_FILL_MISMATCH', 'Broker fill side did not match the order. The order was not applied.')
  }
  if (economics.side === 'buy') assertBuyCash(book, economics.grossMicros + economics.feeMicros)
  else assertSellQuantity(book, order.symbol, economics.quantityMicros)

  const now = clock.now()
  const id = clock.nextId()
  return applyEconomics(book, order.symbol, order.orderType, economics, {
    id,
    mode: book.mode,
    symbol: order.symbol,
    side: order.side,
    orderType: order.orderType,
    qtyMicros: economics.quantityMicros,
    limitPriceMicros: order.limitPriceMicros ?? null,
    makerFeeBps: schedule.makerFeeBps,
    reservedCostMicros: 0n,
    createdAt: now,
  }, clock)
}

export function settleRestingOrders(
  book: BookState,
  quotes: ReadonlyMap<string, Quote>,
  clock: Clock,
): { book: BookState; orders: OrderRecord[]; fills: FillRecord[] } {
  const remaining: RestingOrder[] = []
  const orders: OrderRecord[] = []
  const fills: FillRecord[] = []
  let account = book.account

  for (let index = 0; index < book.openOrders.length; index += 1) {
    const open = book.openOrders[index]
    const quote = quotes.get(open.symbol)
    const economics = quote ? planRestingFill(open, quote) : null
    if (!economics) {
      remaining.push(open)
      continue
    }
    const stillReserved = [...remaining, open, ...book.openOrders.slice(index + 1)]
    const snapshot: BookState = { ...book, account, openOrders: stillReserved }
    try {
      if (open.side === 'buy') assertBuyCash(snapshot, economics.grossMicros + economics.feeMicros, open.id)
      else assertSellQuantity(snapshot, open.symbol, open.qtyMicros, open.id)
      const applied = applyFill(account, open.symbol, economics)
      const now = clock.now()
      account = applied.account
      const order: OrderRecord = {
        id: open.id,
        mode: book.mode,
        symbol: open.symbol,
        side: open.side,
        orderType: 'limit',
        qtyMicros: open.qtyMicros,
        limitPriceMicros: open.limitPriceMicros,
        makerFeeBps: open.makerFeeBps,
        reservedCostMicros: open.reservedCostMicros,
        status: 'filled',
        createdAt: open.createdAt,
        updatedAt: now,
      }
      orders.push(order)
      fills.push(toFill(clock.nextId(), open.id, book.mode, open.symbol, 'limit', economics, applied.realizedPnlMicros, now))
    } catch (error) {
      if (!(error instanceof TradingError)) throw error
      remaining.push(open)
    }
  }

  return {
    book: { ...book, account, openOrders: remaining },
    orders,
    fills,
  }
}

export function cancelOpenOrder(book: BookState, orderId: string, now: string): { book: BookState; order: OrderRecord } {
  const open = book.openOrders.find(order => order.id === orderId)
  if (!open) throw new TradingError('ORDER_NOT_FOUND', 'That order is not open.', 404)
  return {
    book: { ...book, openOrders: book.openOrders.filter(order => order.id !== orderId) },
    order: {
      id: open.id,
      mode: book.mode,
      symbol: open.symbol,
      side: open.side,
      orderType: 'limit',
      qtyMicros: open.qtyMicros,
      limitPriceMicros: open.limitPriceMicros,
      makerFeeBps: open.makerFeeBps,
      reservedCostMicros: open.reservedCostMicros,
      status: 'cancelled',
      createdAt: open.createdAt,
      updatedAt: now,
    },
  }
}

export function setEngineEnabled(
  book: BookState,
  enabled: boolean,
  confirmationPhrase?: string,
): BookState {
  if (book.mode === 'live' && enabled && (confirmationPhrase ?? '').trim() !== PHRASES.enableLive) {
    throw new TradingError('LIVE_CONFIRMATION_REQUIRED', `Type ${PHRASES.enableLive} to enable the live engine. Live orders stay blocked.`)
  }
  if (book.mode === 'paper') {
    return { ...book, enabled, armed: false }
  }
  return { ...book, enabled, armed: enabled ? book.armed : false }
}

export function setLiveArmed(book: BookState, armed: boolean, confirmationPhrase?: string): BookState {
  if (book.mode !== 'live') {
    throw new TradingError('PAPER_HAS_NO_ARM', 'Paper trading does not use an arm switch.')
  }
  if (!armed) return { ...book, armed: false }
  if (!book.enabled) {
    throw new TradingError('LIVE_DISABLED', 'Enable live trading before arming it.')
  }
  if ((confirmationPhrase ?? '').trim() !== PHRASES.armLive) {
    throw new TradingError('LIVE_CONFIRMATION_REQUIRED', `Type ${PHRASES.armLive} to arm the live engine. Arming still cannot send an order in this build.`)
  }
  return { ...book, armed: true }
}

export function executionBlock(book: BookState, broker: BrokerGateway): { canTrade: boolean; reason: string | null } {
  if (book.mode === 'paper') {
    if (!book.enabled) return { canTrade: false, reason: 'Paper trading is turned off.' }
    return { canTrade: true, reason: null }
  }
  if (!book.enabled) {
    return { canTrade: false, reason: 'Live orders are blocked. The live engine is disabled, so nothing is sent to an exchange.' }
  }
  if (!book.armed) {
    return {
      canTrade: false,
      reason: 'Live trading is not armed. Arming is a separate lock and still cannot send orders until a broker is configured.',
    }
  }
  if (!broker.configured) {
    return { canTrade: false, reason: 'Live broker is not configured. No live order can be sent.' }
  }
  if (!broker.implemented) {
    return { canTrade: false, reason: 'Live order routing is not enabled in this build. No order is sent to an exchange.' }
  }
  return { canTrade: true, reason: null }
}

export function resetPaperBook(book: BookState, startingBalanceMicros: bigint): BookState {
  if (book.mode !== 'paper') {
    throw new TradingError('LIVE_RESET_BLOCKED', 'Live ledger reset is blocked so a future brokerage balance cannot be wiped from here.')
  }
  return {
    ...book,
    openOrders: [],
    account: {
      cashMicros: startingBalanceMicros,
      startingBalanceMicros,
      realizedPnlMicros: 0n,
      totalFeesMicros: 0n,
      positions: [],
    },
  }
}

export function previewNotes(plan: OrderPlan, mode: TradingMode): string[] {
  const venue = mode === 'paper'
    ? 'Paper order. Nothing is sent to an exchange.'
    : 'Live preview only. Confirming here does not bypass the live locks.'
  return [...plan.notes, venue]
}
