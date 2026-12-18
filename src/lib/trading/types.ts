export type TradingMode = 'paper' | 'live'
export type Side = 'buy' | 'sell'
export type OrderType = 'market' | 'limit'
export type Liquidity = 'maker' | 'taker'
export type OrderStatus = 'open' | 'filled' | 'cancelled'

export interface FeeSchedule {
  makerFeeBps: number
  takerFeeBps: number
  slippageBps: number
}

export interface Quote {
  symbol: string
  bidMicros: bigint
  askMicros: bigint
  lastMicros: bigint
  source: string
  fetchedAt: string
  stale: boolean
}

export interface OrderDraft {
  symbol: string
  side: Side
  orderType: OrderType
  quantityMicros?: bigint
  notionalMicros?: bigint
  limitPriceMicros?: bigint
}

export interface FillEconomics {
  side: Side
  liquidity: Liquidity
  feeBps: number
  slippageBps: number
  fillPriceMicros: bigint
  quantityMicros: bigint
  grossMicros: bigint
  feeMicros: bigint
  slippageMicros: bigint
  /** Cash change. Buys are negative (cost); sells are positive (proceeds). */
  netMicros: bigint
  referenceMicros: bigint
}

export interface Position {
  symbol: string
  qtyMicros: bigint
  totalCostMicros: bigint
}

export interface AccountState {
  cashMicros: bigint
  startingBalanceMicros: bigint
  realizedPnlMicros: bigint
  totalFeesMicros: bigint
  positions: Position[]
}

export interface RestingOrder {
  id: string
  symbol: string
  side: Side
  qtyMicros: bigint
  limitPriceMicros: bigint
  makerFeeBps: number
  reservedCostMicros: bigint
  createdAt: string
}

export interface BookState {
  mode: TradingMode
  enabled: boolean
  armed: boolean
  account: AccountState
  openOrders: RestingOrder[]
}

export interface OrderRecord {
  id: string
  mode: TradingMode
  symbol: string
  side: Side
  orderType: OrderType
  qtyMicros: bigint
  limitPriceMicros: bigint | null
  makerFeeBps: number
  reservedCostMicros: bigint
  status: OrderStatus
  createdAt: string
  updatedAt: string
}

export interface FillRecord {
  id: string
  orderId: string
  mode: TradingMode
  symbol: string
  side: Side
  orderType: OrderType
  liquidity: Liquidity
  qtyMicros: bigint
  fillPriceMicros: bigint
  grossMicros: bigint
  feeMicros: bigint
  feeBps: number
  slippageMicros: bigint
  slippageBps: number
  netMicros: bigint
  realizedPnlMicros: bigint
  createdAt: string
}

export interface TradingSettings {
  startingBalanceMicros: bigint
  makerFeeBps: number
  takerFeeBps: number
  slippageBps: number
  paperEnabled: boolean
  liveEnabled: boolean
  liveArmed: boolean
  aiEnabled: boolean
  aiBaseUrl: string
  aiModel: string
  aiApiKey: string
}

export interface Clock {
  now(): string
  nextId(): string
}
