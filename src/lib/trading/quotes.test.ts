import assert from 'node:assert/strict'
import test from 'node:test'
import { TradingError } from './errors'
import { fetchPublicQuote, quoteFromExchangeTicker, quoteFromSpot } from './quotes'
import { microsToDecimal } from './money'

test('exchange and spot payloads become quotes', () => {
  const ticker = quoteFromExchangeTicker('BTC-USD', { price: '100.12', bid: '100.01', ask: '100.20' }, '2026-01-01T00:00:00.000Z')
  assert.equal(microsToDecimal(ticker.bidMicros), '100.01')
  assert.equal(microsToDecimal(ticker.askMicros), '100.2')
  assert.equal(ticker.source, 'coinbase-exchange')
  const spot = quoteFromSpot('ETH-USD', { data: { amount: '2000.5' } }, '2026-01-01T00:00:00.000Z')
  assert.equal(microsToDecimal(spot.bidMicros), '2000.5')
  assert.equal(spot.bidMicros, spot.askMicros)
})

test('quote fetch falls back to spot, then to a stale cache', async () => {
  const cache = new Map()
  let calls = 0
  const fetchImpl: typeof fetch = async (input) => {
    calls += 1
    const url = String(input)
    if (url.includes('/ticker')) return new Response('nope', { status: 429 })
    if (url.includes('/spot')) return Response.json({ data: { amount: '10' } })
    throw new Error(`unexpected ${url}`)
  }
  const quote = await fetchPublicQuote('sol-usd', { fetchImpl, nowMs: () => 1_000, cache, freshMs: 5_000 })
  assert.equal(quote.symbol, 'SOL-USD')
  assert.equal(quote.source, 'coinbase-spot')
  assert.equal(quote.stale, false)
  assert.equal(calls, 2)

  const failing: typeof fetch = async () => new Response('down', { status: 503 })
  const stale = await fetchPublicQuote('SOL-USD', { fetchImpl: failing, nowMs: () => 10_000, cache, freshMs: 5_000 })
  assert.equal(stale.stale, true)
  assert.equal(microsToDecimal(stale.lastMicros), '10')

  await assert.rejects(
    () => fetchPublicQuote('ADA-USD', { fetchImpl: failing, nowMs: () => 10_000, cache: new Map(), freshMs: 5_000 }),
    (error: unknown) => error instanceof TradingError && error.code === 'QUOTE_UNAVAILABLE',
  )
})
