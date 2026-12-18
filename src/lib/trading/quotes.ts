import { TradingError } from './errors'
import { decimalToMicros } from './money'
import type { Quote } from './types'

const EXCHANGE_TICKER = 'https://api.exchange.coinbase.com/products'
const SPOT_PRICE = 'https://api.coinbase.com/v2/prices'
const FRESH_MS = 5_000

export interface QuoteCacheEntry {
  quote: Quote
  at: number
}

export interface QuoteFetchOptions {
  fetchImpl?: typeof fetch
  nowMs?: () => number
  cache?: Map<string, QuoteCacheEntry>
  freshMs?: number
}

const sharedCache = new Map<string, QuoteCacheEntry>()

export function normalizeSymbol(input: string): string {
  const symbol = input.trim().toUpperCase()
  if (!/^[A-Z0-9]{2,12}-[A-Z]{2,5}$/.test(symbol)) {
    throw new TradingError('INVALID_SYMBOL', 'Use a pair like BTC-USD.')
  }
  return symbol
}

function price(value: unknown): bigint {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new TradingError('QUOTE_UNAVAILABLE', 'The price feed returned an unreadable quote.', 503)
  }
  return decimalToMicros(String(value), 'round8')
}

export function quoteFromExchangeTicker(symbol: string, body: unknown, fetchedAt: string): Quote {
  if (!body || typeof body !== 'object') {
    throw new TradingError('QUOTE_UNAVAILABLE', 'Coinbase ticker response was empty.', 503)
  }
  const record = body as Record<string, unknown>
  const last = price(record.price)
  let bid = record.bid == null ? last : price(record.bid)
  let ask = record.ask == null ? last : price(record.ask)
  if (bid > ask) {
    bid = last
    ask = last
  }
  return {
    symbol,
    bidMicros: bid,
    askMicros: ask,
    lastMicros: last,
    source: 'coinbase-exchange',
    fetchedAt,
    stale: false,
  }
}

export function quoteFromSpot(symbol: string, body: unknown, fetchedAt: string): Quote {
  if (!body || typeof body !== 'object') {
    throw new TradingError('QUOTE_UNAVAILABLE', 'Coinbase spot response was empty.', 503)
  }
  const data = (body as { data?: { amount?: unknown } }).data
  const last = price(data?.amount)
  return {
    symbol,
    bidMicros: last,
    askMicros: last,
    lastMicros: last,
    source: 'coinbase-spot',
    fetchedAt,
    stale: false,
  }
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.ok) {
    throw new TradingError('QUOTE_UNAVAILABLE', `Price feed returned HTTP ${response.status}.`, 503)
  }
  return response.json()
}

export async function fetchPublicQuote(symbolInput: string, options: QuoteFetchOptions = {}): Promise<Quote> {
  const symbol = normalizeSymbol(symbolInput)
  const fetchImpl = options.fetchImpl ?? fetch
  const nowMs = options.nowMs ?? Date.now
  const cache = options.cache ?? sharedCache
  const freshMs = options.freshMs ?? FRESH_MS
  const now = nowMs()
  const cached = cache.get(symbol)
  if (cached && now - cached.at <= freshMs) {
    return { ...cached.quote, stale: false }
  }

  const fetchedAt = new Date(now).toISOString()
  const headers = { Accept: 'application/json', 'User-Agent': 'finance-monitor/paper-trading' }
  let lastError: TradingError | null = null

  try {
    const response = await fetchImpl(`${EXCHANGE_TICKER}/${symbol}/ticker`, {
      headers,
      signal: AbortSignal.timeout(8_000),
      cache: 'no-store',
    })
    const quote = quoteFromExchangeTicker(symbol, await readJson(response), fetchedAt)
    cache.set(symbol, { quote, at: now })
    return quote
  } catch (error) {
    lastError = error instanceof TradingError
      ? error
      : new TradingError('QUOTE_UNAVAILABLE', 'Coinbase exchange ticker is unreachable.', 503)
  }

  try {
    const response = await fetchImpl(`${SPOT_PRICE}/${symbol}/spot`, {
      headers,
      signal: AbortSignal.timeout(8_000),
      cache: 'no-store',
    })
    const quote = quoteFromSpot(symbol, await readJson(response), fetchedAt)
    cache.set(symbol, { quote, at: now })
    return quote
  } catch (error) {
    lastError = error instanceof TradingError
      ? error
      : new TradingError('QUOTE_UNAVAILABLE', 'Coinbase spot price is unreachable.', 503)
  }

  if (cached) {
    return { ...cached.quote, stale: true, source: `${cached.quote.source}:cached` }
  }
  throw lastError ?? new TradingError('QUOTE_UNAVAILABLE', 'No public price is available.', 503)
}

export function fetchCoinbaseQuote(symbol: string): Promise<Quote> {
  return fetchPublicQuote(symbol)
}
