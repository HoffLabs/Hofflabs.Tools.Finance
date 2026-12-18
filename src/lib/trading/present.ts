import { averageCostMicros, marketValueMicros, valueAccount } from './accounting'
import { executionBlock } from './engine'
import { MICROS, bpsToPercentString, divRound, formatUsdMicros, microsToDecimal, signOf } from './money'
import type { BrokerGateway } from './broker'
import type { BookState, FillRecord, Quote, RestingOrder, TradingMode, TradingSettings } from './types'

export interface MoneyView {
  micros: string
  display: string
  sign: -1 | 0 | 1
}

export interface PositionView {
  symbol: string
  quantity: MoneyView
  averageCost: MoneyView
  mark: MoneyView | null
  marketValue: MoneyView | null
  unrealizedPnl: MoneyView | null
  weightDisplay: string | null
}

export interface OpenOrderView {
  id: string
  symbol: string
  side: 'buy' | 'sell'
  quantity: MoneyView
  limitPrice: MoneyView
  reserveDisplay: string
}

export interface PortfolioView {
  mode: TradingMode
  cash: MoneyView
  equity: MoneyView | null
  equityPartial: boolean
  unrealizedPnl: MoneyView | null
  realizedPnl: MoneyView
  totalFees: MoneyView
  netReturn: MoneyView | null
  netReturnPercent: string | null
  startingBalance: MoneyView
  positions: PositionView[]
  openOrders: OpenOrderView[]
}

export interface EngineView {
  mode: TradingMode
  enabled: boolean
  armed: boolean
  canTrade: boolean
  blockReason: string | null
  brokerName: string | null
  brokerConfigured: boolean
  brokerImplemented: boolean
}

export interface FillView {
  id: string
  orderId: string
  mode: TradingMode
  symbol: string
  side: 'buy' | 'sell'
  orderType: 'market' | 'limit'
  liquidity: 'maker' | 'taker'
  quantity: MoneyView
  price: MoneyView
  gross: MoneyView
  fee: MoneyView
  feePercent: string
  slippage: MoneyView
  slippageBps: number
  net: MoneyView
  netLabel: string
  realizedPnl: MoneyView
  createdAt: string
}

export interface QuoteView {
  symbol: string
  bid: MoneyView
  ask: MoneyView
  last: MoneyView
  source: string
  fetchedAt: string
  stale: boolean
}

export interface SettingsView {
  startingBalance: string
  makerFeePercent: string
  takerFeePercent: string
  slippageBps: string
  aiEnabled: boolean
  aiBaseUrl: string
  aiModel: string
  aiApiKey: string
  feeScheduleLabel: string
}

export interface TradingStateView {
  defaultMode: 'paper'
  settings: SettingsView
  engines: { paper: EngineView; live: EngineView }
  portfolios: { paper: PortfolioView; live: PortfolioView }
  ledger: { paper: FillView[]; live: FillView[] }
  quoteWarnings: Array<{ symbol: string; message: string }>
}

export interface PreviewView {
  mode: TradingMode
  symbol: string
  side: 'buy' | 'sell'
  orderType: 'market' | 'limit'
  kind: 'fill' | 'rest'
  liquidity: 'maker' | 'taker'
  quantity: MoneyView
  fillPrice: MoneyView
  gross: MoneyView
  fee: MoneyView
  feePercent: string
  slippage: MoneyView
  slippageBps: number
  net: MoneyView
  netLabel: string
  notes: string[]
  stale: boolean
  canSubmit: boolean
  blockReason: string | null
  quote: QuoteView
}

export function usd(value: bigint): MoneyView {
  return { micros: value.toString(), display: formatUsdMicros(value), sign: signOf(value) }
}

export function quantity(value: bigint): MoneyView {
  return { micros: value.toString(), display: microsToDecimal(value), sign: signOf(value) }
}

export function price(value: bigint): MoneyView {
  const absolute = value < 0n ? -value : value
  if (absolute >= MICROS) return usd(value)
  const negative = value < 0n
  const text = microsToDecimal(absolute)
  const [whole, fraction = ''] = text.split('.')
  const padded = (fraction + '00').slice(0, Math.max(2, fraction.length))
  return {
    micros: value.toString(),
    display: `${negative ? '-' : ''}$${whole}.${padded}`,
    sign: signOf(value),
  }
}

function percent(numerator: bigint, denominator: bigint): string | null {
  if (denominator === 0n) return null
  const bps = divRound(numerator * 10_000n, denominator)
  const negative = bps < 0n
  const magnitude = negative ? -bps : bps
  const whole = magnitude / 100n
  const fraction = (magnitude % 100n).toString().padStart(2, '0')
  return `${negative ? '-' : ''}${whole.toString()}.${fraction}%`
}

export function presentQuote(quote: Quote): QuoteView {
  return {
    symbol: quote.symbol,
    bid: price(quote.bidMicros),
    ask: price(quote.askMicros),
    last: price(quote.lastMicros),
    source: quote.source,
    fetchedAt: quote.fetchedAt,
    stale: quote.stale,
  }
}

export function presentPortfolio(book: BookState, marks: ReadonlyMap<string, bigint | null>): PortfolioView {
  const valuation = valueAccount(book.account, marks)
  const equity = valuation.partial ? null : usd(valuation.equityMicros)
  const net = valuation.partial ? null : valuation.equityMicros - book.account.startingBalanceMicros
  const positions: PositionView[] = book.account.positions.map(position => {
    const mark = marks.get(position.symbol)
    const known = mark != null && mark > 0n
    const market = known ? marketValueMicros(position, mark) : null
    const weight = market != null && !valuation.partial && valuation.equityMicros > 0n
      ? percent(market, valuation.equityMicros)
      : null
    return {
      symbol: position.symbol,
      quantity: quantity(position.qtyMicros),
      averageCost: price(averageCostMicros(position)),
      mark: known ? price(mark) : null,
      marketValue: market == null ? null : usd(market),
      unrealizedPnl: market == null ? null : usd(market - position.totalCostMicros),
      weightDisplay: weight,
    }
  })
  return {
    mode: book.mode,
    cash: usd(book.account.cashMicros),
    equity,
    equityPartial: valuation.partial,
    unrealizedPnl: valuation.partial ? null : usd(valuation.unrealizedPnlMicros),
    realizedPnl: usd(book.account.realizedPnlMicros),
    totalFees: usd(book.account.totalFeesMicros),
    netReturn: net == null ? null : usd(net),
    netReturnPercent: net == null ? null : percent(net, book.account.startingBalanceMicros),
    startingBalance: usd(book.account.startingBalanceMicros),
    positions,
    openOrders: book.openOrders.map(presentOpenOrder),
  }
}

function presentOpenOrder(order: RestingOrder): OpenOrderView {
  return {
    id: order.id,
    symbol: order.symbol,
    side: order.side,
    quantity: quantity(order.qtyMicros),
    limitPrice: price(order.limitPriceMicros),
    reserveDisplay: order.side === 'buy'
      ? `Reserves ${formatUsdMicros(order.reservedCostMicros)} including the maker fee`
      : `Reserves ${microsToDecimal(order.qtyMicros)} ${order.symbol.split('-')[0]}`,
  }
}

export function presentFill(fill: FillRecord): FillView {
  return {
    id: fill.id,
    orderId: fill.orderId,
    mode: fill.mode,
    symbol: fill.symbol,
    side: fill.side,
    orderType: fill.orderType,
    liquidity: fill.liquidity,
    quantity: quantity(fill.qtyMicros),
    price: price(fill.fillPriceMicros),
    gross: usd(fill.grossMicros),
    fee: usd(fill.feeMicros),
    feePercent: bpsToPercentString(fill.feeBps),
    slippage: usd(fill.slippageMicros),
    slippageBps: fill.slippageBps,
    net: usd(fill.netMicros < 0n ? -fill.netMicros : fill.netMicros),
    netLabel: fill.side === 'buy' ? 'Net debit' : 'Net proceeds',
    realizedPnl: usd(fill.realizedPnlMicros),
    createdAt: fill.createdAt,
  }
}

export function presentEngine(book: BookState, broker: BrokerGateway): EngineView {
  const block = executionBlock(book, broker)
  return {
    mode: book.mode,
    enabled: book.enabled,
    armed: book.armed,
    canTrade: block.canTrade,
    blockReason: block.reason,
    brokerName: book.mode === 'live' ? broker.name : null,
    brokerConfigured: book.mode === 'live' ? broker.configured : false,
    brokerImplemented: book.mode === 'live' ? broker.implemented : false,
  }
}

export function presentSettings(settings: TradingSettings): SettingsView {
  return {
    startingBalance: microsToDecimal(settings.startingBalanceMicros),
    makerFeePercent: bpsToPercentString(settings.makerFeeBps),
    takerFeePercent: bpsToPercentString(settings.takerFeeBps),
    slippageBps: String(settings.slippageBps),
    aiEnabled: settings.aiEnabled,
    aiBaseUrl: settings.aiBaseUrl,
    aiModel: settings.aiModel,
    aiApiKey: settings.aiApiKey,
    feeScheduleLabel: `Maker ${bpsToPercentString(settings.makerFeeBps)}% · Taker ${bpsToPercentString(settings.takerFeeBps)}% · Slippage ${settings.slippageBps} bps`,
  }
}
