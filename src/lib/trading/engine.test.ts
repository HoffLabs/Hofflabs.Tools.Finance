import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { valueAccount } from './accounting'
import { CoinbaseAdvancedTradeBroker, type BrokerDecision } from './broker'
import { COINBASE_ADVANCED_US_INTRO } from './defaults'
import { TradingError } from './errors'
import { executionBlock, resetPaperBook, setEngineEnabled, setLiveArmed, settleRestingOrders, submitOrder } from './engine'
import { planOrder } from './fees'
import { decimalToMicros, microsToDecimal } from './money'
import type { BookState, Clock, FeeSchedule, Quote } from './types'

const intro: FeeSchedule = {
  makerFeeBps: COINBASE_ADVANCED_US_INTRO.makerFeeBps,
  takerFeeBps: COINBASE_ADVANCED_US_INTRO.takerFeeBps,
  slippageBps: 0,
}

function clock(): Clock {
  let id = 0
  let tick = 0
  const base = Date.parse('2026-01-01T00:00:00.000Z')
  return {
    now: () => new Date(base + (++tick)).toISOString(),
    nextId: () => `id-${++id}`,
  }
}

function quote(symbol: string, price: string, over: Partial<Quote> = {}): Quote {
  const px = decimalToMicros(price, 'strict8')
  return {
    symbol,
    bidMicros: px,
    askMicros: px,
    lastMicros: px,
    source: 'test',
    fetchedAt: '2026-01-01T00:00:00.000Z',
    stale: false,
    ...over,
  }
}

function book(mode: 'paper' | 'live', cash: string, flags: Partial<Pick<BookState, 'enabled' | 'armed'>> = {}): BookState {
  const amount = decimalToMicros(cash, 'strict8', true)
  return {
    mode,
    enabled: flags.enabled ?? mode === 'paper',
    armed: flags.armed ?? false,
    openOrders: [],
    account: {
      cashMicros: amount,
      startingBalanceMicros: amount,
      realizedPnlMicros: 0n,
      totalFeesMicros: 0n,
      positions: [],
    },
  }
}

class SpyBroker extends CoinbaseAdvancedTradeBroker {
  calls = 0
  override get configured() { return true }
  override get implemented() { return true }
  protected override transmit(): BrokerDecision {
    this.calls += 1
    return { ok: true, execution: 'simulate' }
  }
}

class ConfiguredButBlockedBroker extends CoinbaseAdvancedTradeBroker {
  calls = 0
  override get configured() { return true }
  protected override transmit(): BrokerDecision {
    this.calls += 1
    return super.transmit({ mode: 'live', symbol: 'BTC-USD', side: 'buy', orderType: 'market', planned: null })
  }
}

test('taker fee and 5 bps slippage match the US intro schedule', () => {
  const schedule: FeeSchedule = { ...intro, slippageBps: COINBASE_ADVANCED_US_INTRO.slippageBps }
  const plan = planOrder(
    { symbol: 'BTC-USD', side: 'buy', orderType: 'market', quantityMicros: decimalToMicros('1', 'strict8') },
    quote('BTC-USD', '100'),
    schedule,
  )
  assert.equal(plan.kind, 'fill')
  if (plan.kind !== 'fill') return
  assert.equal(plan.economics.liquidity, 'taker')
  assert.equal(plan.economics.feeBps, 90)
  assert.equal(microsToDecimal(plan.economics.fillPriceMicros), '100.05')
  assert.equal(microsToDecimal(plan.economics.grossMicros), '100.05')
  assert.equal(microsToDecimal(plan.economics.feeMicros), '0.90045')
  assert.equal(microsToDecimal(plan.economics.slippageMicros), '0.05')
  assert.equal(plan.economics.slippageBps, 5)
  assert.equal(microsToDecimal(plan.economics.netMicros), '-100.95045')
})

test('average cost, realized and unrealized P&L stay consistent after a partial sell', () => {
  const clk = clock()
  const broker = new CoinbaseAdvancedTradeBroker()
  const bought = submitOrder(
    book('paper', '1000'),
    { symbol: 'ETH-USD', side: 'buy', orderType: 'market', quantityMicros: decimalToMicros('2', 'strict8') },
    quote('ETH-USD', '50'),
    intro,
    broker,
    undefined,
    clk,
  )
  assert.equal(microsToDecimal(bought.fill!.feeMicros), '0.9')
  assert.equal(microsToDecimal(bought.book.account.positions[0].totalCostMicros), '100.9')
  assert.equal(broker instanceof CoinbaseAdvancedTradeBroker, true)

  const sold = submitOrder(
    bought.book,
    { symbol: 'ETH-USD', side: 'sell', orderType: 'market', quantityMicros: decimalToMicros('1', 'strict8') },
    quote('ETH-USD', '60'),
    intro,
    broker,
    undefined,
    clk,
  )
  assert.equal(microsToDecimal(sold.fill!.feeMicros), '0.54')
  assert.equal(microsToDecimal(sold.fill!.realizedPnlMicros), '9.01')
  assert.equal(microsToDecimal(sold.book.account.realizedPnlMicros), '9.01')
  assert.equal(microsToDecimal(sold.book.account.totalFeesMicros), '1.44')
  assert.equal(microsToDecimal(sold.book.account.cashMicros), '958.56')
  const mark = new Map<string, bigint | null>([['ETH-USD', decimalToMicros('60', 'strict8')]])
  const valuation = valueAccount(sold.book.account, mark)
  assert.equal(valuation.partial, false)
  assert.equal(microsToDecimal(valuation.unrealizedPnlMicros), '9.55')
  assert.equal(microsToDecimal(valuation.equityMicros - sold.book.account.startingBalanceMicros), '18.56')
  assert.equal(
    microsToDecimal(sold.book.account.realizedPnlMicros + valuation.unrealizedPnlMicros),
    microsToDecimal(valuation.equityMicros - sold.book.account.startingBalanceMicros),
  )
})

test('a resting limit fills as maker with no slippage and reserves cash until then', () => {
  const clk = clock()
  const broker = new CoinbaseAdvancedTradeBroker()
  const rested = submitOrder(
    book('paper', '1000'),
    { symbol: 'SOL-USD', side: 'buy', orderType: 'limit', quantityMicros: decimalToMicros('1', 'strict8'), limitPriceMicros: decimalToMicros('49', 'strict8') },
    quote('SOL-USD', '50'),
    intro,
    broker,
    undefined,
    clk,
  )
  assert.equal(rested.fill, null)
  assert.equal(rested.order.status, 'open')
  assert.equal(microsToDecimal(rested.book.account.cashMicros), '1000')
  assert.throws(
    () => submitOrder(
      rested.book,
      { symbol: 'SOL-USD', side: 'buy', orderType: 'market', notionalMicros: decimalToMicros('980', 'strict8') },
      quote('SOL-USD', '50'),
      intro,
      broker,
      undefined,
      clk,
    ),
    (error: unknown) => error instanceof TradingError && error.code === 'INSUFFICIENT_CASH',
  )
  const settled = settleRestingOrders(rested.book, new Map([['SOL-USD', quote('SOL-USD', '49')]]), clk)
  assert.equal(settled.fills.length, 1)
  assert.equal(settled.fills[0].liquidity, 'maker')
  assert.equal(settled.fills[0].feeBps, 50)
  assert.equal(microsToDecimal(settled.fills[0].slippageMicros), '0')
  assert.equal(microsToDecimal(settled.fills[0].feeMicros), '0.245')
  assert.equal(settled.book.openOrders.length, 0)
})

test('paper and live ledgers stay isolated and live orders are gated', () => {
  const clk = clock()
  const broker = new SpyBroker()
  const paper = book('paper', '10000')
  const live = book('live', '5000', { enabled: true, armed: true })
  const paperCash = paper.account.cashMicros
  const liveCash = live.account.cashMicros

  const paperFill = submitOrder(
    paper,
    { symbol: 'BTC-USD', side: 'buy', orderType: 'market', quantityMicros: decimalToMicros('1', 'strict8') },
    quote('BTC-USD', '100'),
    intro,
    broker,
    PHRASE,
    clk,
  )
  assert.equal(broker.calls, 0)
  assert.equal(paper.account.cashMicros, paperCash)
  assert.equal(live.account.cashMicros, liveCash)
  assert.notEqual(paperFill.book.account.cashMicros, paperCash)

  assert.throws(
    () => submitOrder(live, { symbol: 'BTC-USD', side: 'buy', orderType: 'market', quantityMicros: decimalToMicros('1', 'strict8') }, quote('BTC-USD', '100'), intro, broker, 'please', clk),
    (error: unknown) => error instanceof TradingError && error.code === 'LIVE_CONFIRMATION_REQUIRED',
  )
  assert.equal(broker.calls, 0)
  assert.equal(live.account.cashMicros, liveCash)

  const liveFill = submitOrder(
    live,
    { symbol: 'ETH-USD', side: 'buy', orderType: 'market', quantityMicros: decimalToMicros('1', 'strict8') },
    quote('ETH-USD', '100'),
    intro,
    broker,
    'PLACE LIVE ORDER',
    clk,
  )
  assert.equal(broker.calls, 1)
  assert.equal(liveFill.fill?.mode, 'live')
  assert.equal(paperFill.book.account.cashMicros !== liveFill.book.account.cashMicros, true)
  assert.equal(paper.account.positions.length, 0)
  assert.equal(live.account.positions.length, 0)
  assert.equal(liveFill.book.account.positions[0].symbol, 'ETH-USD')
  assert.equal(paperFill.book.account.positions[0].symbol, 'BTC-USD')
})

const PHRASE = 'PLACE LIVE ORDER'

test('production live broker never applies a fill, even when armed and confirmed', () => {
  const broker = new ConfiguredButBlockedBroker()
  const live = book('live', '5000', { enabled: true, armed: true })
  assert.equal(executionBlock(live, broker).canTrade, false)
  assert.throws(
    () => submitOrder(
      live,
      { symbol: 'BTC-USD', side: 'buy', orderType: 'market', quantityMicros: decimalToMicros('1', 'strict8') },
      quote('BTC-USD', '100'),
      intro,
      broker,
      'PLACE LIVE ORDER',
      clock(),
    ),
    (error: unknown) => error instanceof TradingError && error.code === 'LIVE_BROKER_NOT_IMPLEMENTED',
  )
  assert.equal(microsToDecimal(live.account.cashMicros), '5000')
  assert.equal(broker.calls, 1)
  const source = readFileSync(new URL('./broker.ts', import.meta.url), 'utf8')
  assert.equal(source.includes('fetch('), false)
})

test('engine controls do not cross modes', () => {
  const paper = book('paper', '10000')
  const live = book('live', '0')
  assert.throws(
    () => setEngineEnabled(live, true, 'enable'),
    (error: unknown) => error instanceof TradingError && error.code === 'LIVE_CONFIRMATION_REQUIRED',
  )
  const enabled = setEngineEnabled(live, true, 'ENABLE LIVE TRADING')
  assert.equal(enabled.enabled, true)
  assert.equal(enabled.armed, false)
  assert.equal(paper.enabled, true)
  const armed = setLiveArmed(enabled, true, 'ARM LIVE TRADING')
  assert.equal(armed.armed, true)
  const disabled = setEngineEnabled(armed, false)
  assert.equal(disabled.enabled, false)
  assert.equal(disabled.armed, false)
  assert.throws(() => resetPaperBook(live, 1n), (error: unknown) => error instanceof TradingError && error.code === 'LIVE_RESET_BLOCKED')
})

test('a mismatched broker fill is rejected before cash moves', () => {
  class BadFillBroker extends CoinbaseAdvancedTradeBroker {
    override get configured() { return true }
    override get implemented() { return true }
    protected override transmit(): BrokerDecision {
      const economics = planOrder(
        { symbol: 'BTC-USD', side: 'buy', orderType: 'market', quantityMicros: decimalToMicros('1', 'strict8') },
        quote('BTC-USD', '100'),
        intro,
      )
      if (economics.kind !== 'fill') throw new Error('expected fill')
      return { ok: true, execution: 'reported', economics: { ...economics.economics, grossMicros: 1n } }
    }
  }
  const live = book('live', '5000', { enabled: true, armed: true })
  assert.throws(
    () => submitOrder(live, { symbol: 'BTC-USD', side: 'buy', orderType: 'market', quantityMicros: decimalToMicros('1', 'strict8') }, quote('BTC-USD', '100'), intro, new BadFillBroker(), 'PLACE LIVE ORDER', clock()),
    (error: unknown) => error instanceof TradingError && error.code === 'BROKER_FILL_MISMATCH',
  )
  assert.equal(microsToDecimal(live.account.cashMicros), '5000')
})
