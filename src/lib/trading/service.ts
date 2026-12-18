import { buildEconomics, planOrder } from './fees'
import { ADVISORY_DISCLAIMER, PHRASES } from './defaults'
import { assertModelName, buildAdviceFacts, normalizeOpenAiBaseUrl, requestAdvice } from './advisor'
import { productionBroker, type BrokerGateway } from './broker'
import {
  cancelOpenOrder,
  executionBlock,
  previewNotes,
  resetPaperBook,
  setEngineEnabled,
  setLiveArmed,
  settleRestingOrders,
  submitOrder,
} from './engine'
import { TradingError } from './errors'
import { decimalToMicros, feePercentToBps, parseBps } from './money'
import { normalizeSymbol, fetchCoinbaseQuote } from './quotes'
import {
  loadOrCreateTrading,
  persistBook,
  saveSettings,
  type LoadedTrading,
} from './repository'
import {
  presentEngine,
  presentFill,
  presentPortfolio,
  presentQuote,
  presentSettings,
  price,
  quantity,
  usd,
  type FillView,
  type PreviewView,
  type TradingStateView,
} from './present'
import type { Sql } from './sql'
import type { BookState, Clock, FeeSchedule, OrderDraft, Quote, TradingMode, TradingSettings } from './types'

export interface TradingServices extends Clock {
  fetchQuote(symbol: string): Promise<Quote>
  broker: BrokerGateway
  fetchImpl?: typeof fetch
}

const tails = new Map<string, Promise<void>>()

export function withTradingLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const previous = tails.get(userId) ?? Promise.resolve()
  const current = previous.then(fn, fn)
  tails.set(userId, current.then(() => undefined, () => undefined))
  return current
}

export function defaultTradingServices(): TradingServices {
  return {
    now: () => new Date().toISOString(),
    nextId: () => crypto.randomUUID(),
    fetchQuote: symbol => fetchCoinbaseQuote(symbol),
    broker: productionBroker(),
  }
}

export function scheduleOf(settings: TradingSettings): FeeSchedule {
  return {
    makerFeeBps: settings.makerFeeBps,
    takerFeeBps: settings.takerFeeBps,
    slippageBps: settings.slippageBps,
  }
}

export function parseMode(value: unknown): TradingMode {
  if (value !== 'paper' && value !== 'live') {
    throw new TradingError('INVALID_MODE', 'Mode must be paper or live.')
  }
  return value
}

export function parseOrderDraft(input: {
  symbol?: unknown
  side?: unknown
  orderType?: unknown
  quantity?: unknown
  notional?: unknown
  limitPrice?: unknown
}): OrderDraft {
  if (typeof input.symbol !== 'string') throw new TradingError('INVALID_SYMBOL', 'Choose a symbol.')
  if (input.side !== 'buy' && input.side !== 'sell') throw new TradingError('INVALID_ORDER', 'Side must be buy or sell.')
  if (input.orderType !== 'market' && input.orderType !== 'limit') {
    throw new TradingError('INVALID_ORDER', 'Order type must be market or limit.')
  }
  const quantityText = typeof input.quantity === 'string' ? input.quantity.trim() : ''
  const notionalText = typeof input.notional === 'string' ? input.notional.trim() : ''
  const draft: OrderDraft = {
    symbol: normalizeSymbol(input.symbol),
    side: input.side,
    orderType: input.orderType,
  }
  if (quantityText) draft.quantityMicros = decimalToMicros(quantityText, 'strict8')
  if (notionalText) draft.notionalMicros = decimalToMicros(notionalText, 'strict8')
  if (input.orderType === 'limit') {
    if (typeof input.limitPrice !== 'string' || !input.limitPrice.trim()) {
      throw new TradingError('INVALID_LIMIT', 'Limit orders need a limit price.')
    }
    draft.limitPriceMicros = decimalToMicros(input.limitPrice, 'strict8')
  }
  return draft
}

function bookOf(loaded: LoadedTrading, mode: TradingMode): BookState {
  return mode === 'paper' ? loaded.paper : loaded.live
}

function accountId(loaded: LoadedTrading, mode: TradingMode): string {
  return mode === 'paper' ? loaded.paperAccountId : loaded.liveAccountId
}

async function quotesFor(symbols: string[], services: TradingServices): Promise<{
  quotes: Map<string, Quote>
  warnings: Array<{ symbol: string; message: string }>
}> {
  const quotes = new Map<string, Quote>()
  const warnings: Array<{ symbol: string; message: string }> = []
  await Promise.all(symbols.map(async symbol => {
    try {
      const quote = await services.fetchQuote(symbol)
      quotes.set(symbol, quote)
      if (quote.stale) warnings.push({ symbol, message: 'Using the last saved quote because the price feed did not respond.' })
    } catch (error) {
      const message = error instanceof TradingError ? error.message : 'Price unavailable.'
      warnings.push({ symbol, message })
    }
  }))
  return { quotes, warnings }
}

function marksFrom(quotes: ReadonlyMap<string, Quote>): Map<string, bigint | null> {
  const marks = new Map<string, bigint | null>()
  for (const [symbol, quote] of quotes) marks.set(symbol, quote.lastMicros)
  return marks
}

function stateFrom(loaded: LoadedTrading, quotes: Map<string, Quote>, warnings: Array<{ symbol: string; message: string }>, broker: BrokerGateway): TradingStateView {
  const marks = marksFrom(quotes)
  for (const position of [...loaded.paper.account.positions, ...loaded.live.account.positions]) {
    if (!marks.has(position.symbol)) marks.set(position.symbol, null)
  }
  return {
    defaultMode: 'paper',
    settings: presentSettings(loaded.settings),
    engines: {
      paper: presentEngine(loaded.paper, broker),
      live: presentEngine(loaded.live, broker),
    },
    portfolios: {
      paper: presentPortfolio(loaded.paper, marks),
      live: presentPortfolio(loaded.live, marks),
    },
    ledger: {
      paper: loaded.fills.paper.map(presentFill),
      live: loaded.fills.live.map(presentFill),
    },
    quoteWarnings: warnings,
  }
}

export async function getTradingState(sql: Sql, userId: string, services: TradingServices = defaultTradingServices()): Promise<TradingStateView> {
  return withTradingLock(userId, async () => {
    const loaded = await loadOrCreateTrading(sql, userId, services)
    const symbols = new Set<string>()
    for (const book of [loaded.paper, loaded.live]) {
      for (const position of book.account.positions) symbols.add(position.symbol)
      for (const order of book.openOrders) symbols.add(order.symbol)
    }
    const { quotes, warnings } = await quotesFor([...symbols], services)
    const settled = settleRestingOrders(loaded.paper, quotes, services)
    if (settled.fills.length > 0 || settled.orders.length > 0) {
      loaded.paper = settled.book
      await persistBook(sql, userId, loaded.paperAccountId, settled.book, settled.orders, settled.fills, services)
      loaded.fills.paper = [...settled.fills.map(fill => fill), ...loaded.fills.paper].slice(0, 200)
    }
    return stateFrom(loaded, quotes, warnings, services.broker)
  })
}

export async function previewTradingOrder(
  sql: Sql,
  userId: string,
  input: Parameters<typeof parseOrderDraft>[0] & { mode?: unknown },
  services: TradingServices = defaultTradingServices(),
): Promise<PreviewView> {
  return withTradingLock(userId, async () => {
    const loaded = await loadOrCreateTrading(sql, userId, services)
    const mode = parseMode(input.mode ?? 'paper')
    const draft = parseOrderDraft(input)
    const quote = await services.fetchQuote(draft.symbol)
    return buildPreview(bookOf(loaded, mode), draft, quote, scheduleOf(loaded.settings), services.broker)
  })
}

export function buildPreview(
  book: BookState,
  draft: OrderDraft,
  quote: Quote,
  schedule: FeeSchedule,
  broker: BrokerGateway,
): PreviewView {
  const plan = planOrder(draft, quote, schedule)
  const economics = plan.kind === 'fill'
    ? plan.economics
    : buildEconomics({
      side: draft.side,
      liquidity: 'maker',
      feeBps: plan.resting.makerFeeBps,
      fillPriceMicros: plan.resting.limitPriceMicros,
      quantityMicros: plan.resting.quantityMicros,
      referenceMicros: plan.resting.limitPriceMicros,
    })
  const block = executionBlock(book, broker)
  const staleReason = quote.stale ? 'The quote is stale. Refresh it before placing an order.' : null
  const blockReason = block.reason ?? staleReason
  return {
    mode: book.mode,
    symbol: draft.symbol,
    side: draft.side,
    orderType: draft.orderType,
    kind: plan.kind,
    liquidity: economics.liquidity,
    quantity: quantity(economics.quantityMicros),
    fillPrice: price(economics.fillPriceMicros),
    gross: usd(economics.grossMicros),
    fee: usd(economics.feeMicros),
    feePercent: `${bpsLabel(economics.feeBps)}%`,
    slippage: usd(economics.slippageMicros),
    slippageBps: economics.slippageBps,
    net: usd(economics.netMicros < 0n ? -economics.netMicros : economics.netMicros),
    netLabel: draft.side === 'buy' ? (plan.kind === 'rest' ? 'Reserved cash' : 'Net debit') : 'Net proceeds',
    notes: previewNotes(plan, book.mode),
    stale: quote.stale,
    canSubmit: block.canTrade && !quote.stale,
    blockReason,
    quote: presentQuote(quote),
  }
}

function bpsLabel(bps: number): string {
  const whole = Math.trunc(bps / 100)
  const fraction = Math.abs(bps % 100).toString().padStart(2, '0')
  return `${whole}.${fraction}`
}

export async function placeTradingOrder(
  sql: Sql,
  userId: string,
  input: Parameters<typeof parseOrderDraft>[0] & { mode?: unknown; confirmationPhrase?: unknown },
  services: TradingServices = defaultTradingServices(),
): Promise<{ message: string; fill: FillView | null; orderId: string; status: string; mode: TradingMode }> {
  return withTradingLock(userId, async () => {
    const loaded = await loadOrCreateTrading(sql, userId, services)
    const mode = parseMode(input.mode ?? 'paper')
    const draft = parseOrderDraft(input)
    const quote = await services.fetchQuote(draft.symbol)
    const phrase = typeof input.confirmationPhrase === 'string' ? input.confirmationPhrase : undefined
    const result = submitOrder(bookOf(loaded, mode), draft, quote, scheduleOf(loaded.settings), services.broker, phrase, services)
    await persistBook(sql, userId, accountId(loaded, mode), result.book, [result.order], result.fill ? [result.fill] : [], services)
    const message = result.fill
      ? `${mode === 'paper' ? 'Paper' : 'Live'} ${result.fill.side} filled ${result.fill.liquidity}.`
      : `${mode === 'paper' ? 'Paper' : 'Live'} limit order is resting.`
    return {
      message,
      fill: result.fill ? presentFill(result.fill) : null,
      orderId: result.order.id,
      status: result.order.status,
      mode,
    }
  })
}

export async function cancelTradingOrder(
  sql: Sql,
  userId: string,
  input: { mode?: unknown; orderId?: unknown },
  services: TradingServices = defaultTradingServices(),
): Promise<{ message: string }> {
  return withTradingLock(userId, async () => {
    const loaded = await loadOrCreateTrading(sql, userId, services)
    const mode = parseMode(input.mode)
    if (typeof input.orderId !== 'string' || !input.orderId) {
      throw new TradingError('ORDER_NOT_FOUND', 'Choose an open order to cancel.', 404)
    }
    const book = bookOf(loaded, mode)
    const result = cancelOpenOrder(book, input.orderId, services.now())
    await persistBook(sql, userId, accountId(loaded, mode), result.book, [result.order], [], services)
    return { message: 'Order cancelled. Reserved cash or quantity was released.' }
  })
}

export async function updateTradingEngine(
  sql: Sql,
  userId: string,
  input: { mode?: unknown; enabled?: unknown; armed?: unknown; confirmationPhrase?: unknown },
  services: TradingServices = defaultTradingServices(),
): Promise<TradingStateView> {
  return withTradingLock(userId, async () => {
    const loaded = await loadOrCreateTrading(sql, userId, services)
    const mode = parseMode(input.mode)
    const phrase = typeof input.confirmationPhrase === 'string' ? input.confirmationPhrase : undefined
    if (mode === 'paper') {
      if (typeof input.enabled !== 'boolean') throw new TradingError('INVALID_ENGINE', 'Paper trading needs an enabled flag.')
      loaded.paper = setEngineEnabled(loaded.paper, input.enabled, phrase)
    } else {
      let live = loaded.live
      if (typeof input.enabled === 'boolean') live = setEngineEnabled(live, input.enabled, phrase)
      if (typeof input.armed === 'boolean') live = setLiveArmed(live, input.armed, phrase)
      loaded.live = live
    }
    loaded.settings = {
      ...loaded.settings,
      paperEnabled: loaded.paper.enabled,
      liveEnabled: loaded.live.enabled,
      liveArmed: loaded.live.armed,
    }
    await saveSettings(sql, userId, loaded.settings, services.now())
    return stateFrom(loaded, new Map(), [], services.broker)
  })
}

export interface SettingsPatch {
  startingBalance?: unknown
  makerFeePercent?: unknown
  takerFeePercent?: unknown
  slippageBps?: unknown
  aiEnabled?: unknown
  aiBaseUrl?: unknown
  aiModel?: unknown
  aiApiKey?: unknown
}

export async function updateTradingSettings(
  sql: Sql,
  userId: string,
  patch: SettingsPatch,
  services: TradingServices = defaultTradingServices(),
): Promise<TradingStateView> {
  return withTradingLock(userId, async () => {
    const loaded = await loadOrCreateTrading(sql, userId, services)
    const next: TradingSettings = { ...loaded.settings }
    if (typeof patch.startingBalance === 'string') next.startingBalanceMicros = decimalToMicros(patch.startingBalance, 'strict8')
    if (typeof patch.makerFeePercent === 'string') next.makerFeeBps = feePercentToBps(patch.makerFeePercent)
    if (typeof patch.takerFeePercent === 'string') next.takerFeeBps = feePercentToBps(patch.takerFeePercent)
    if (typeof patch.slippageBps === 'string') next.slippageBps = parseBps(patch.slippageBps, 500, 'Slippage')
    if (typeof patch.aiEnabled === 'boolean') next.aiEnabled = patch.aiEnabled
    if (typeof patch.aiBaseUrl === 'string') {
      next.aiBaseUrl = patch.aiBaseUrl.trim() ? normalizeOpenAiBaseUrl(patch.aiBaseUrl) : ''
    }
    if (typeof patch.aiModel === 'string') {
      next.aiModel = patch.aiModel.trim() ? assertModelName(patch.aiModel) : ''
    }
    if (typeof patch.aiApiKey === 'string') {
      if (patch.aiApiKey.length > 512) throw new TradingError('INVALID_AI_KEY', 'That API key is too long.')
      next.aiApiKey = patch.aiApiKey
    }
    if (next.aiEnabled && (!next.aiBaseUrl || !next.aiModel)) {
      throw new TradingError('AI_NOT_CONFIGURED', 'Add a base URL and model name before enabling the advisor.')
    }
    const pristine = loaded.fills.paper.length === 0
      && loaded.paper.openOrders.length === 0
      && loaded.paper.account.positions.length === 0
      && loaded.paper.account.realizedPnlMicros === 0n
      && loaded.paper.account.totalFeesMicros === 0n
      && loaded.paper.account.cashMicros === loaded.paper.account.startingBalanceMicros
    if (pristine && next.startingBalanceMicros !== loaded.paper.account.startingBalanceMicros) {
      loaded.paper = {
        ...loaded.paper,
        account: {
          ...loaded.paper.account,
          cashMicros: next.startingBalanceMicros,
          startingBalanceMicros: next.startingBalanceMicros,
        },
      }
      await persistBook(sql, userId, loaded.paperAccountId, loaded.paper, [], [], services)
    }
    loaded.settings = next
    await saveSettings(sql, userId, next, services.now())
    return stateFrom(loaded, new Map(), [], services.broker)
  })
}

export async function resetPaperTrading(
  sql: Sql,
  userId: string,
  confirmationPhrase: unknown,
  services: TradingServices = defaultTradingServices(),
): Promise<TradingStateView> {
  return withTradingLock(userId, async () => {
    if (typeof confirmationPhrase !== 'string' || confirmationPhrase.trim() !== PHRASES.resetPaper) {
      throw new TradingError('RESET_CONFIRMATION_REQUIRED', `Type ${PHRASES.resetPaper} to reset the paper ledger.`)
    }
    const loaded = await loadOrCreateTrading(sql, userId, services)
    loaded.paper = resetPaperBook(loaded.paper, loaded.settings.startingBalanceMicros)
    await persistBook(sql, userId, loaded.paperAccountId, loaded.paper, [], [], services, true)
    loaded.fills.paper = []
    return stateFrom(loaded, new Map(), [], services.broker)
  })
}

export async function adviseOnTrading(
  sql: Sql,
  userId: string,
  input: { mode?: unknown; kind?: unknown; order?: Parameters<typeof parseOrderDraft>[0] | null; note?: unknown },
  services: TradingServices = defaultTradingServices(),
): Promise<{ commentary: string; disclaimer: string; executed: false }> {
  return withTradingLock(userId, async () => {
    const loaded = await loadOrCreateTrading(sql, userId, services)
    if (!loaded.settings.aiEnabled || !loaded.settings.aiBaseUrl || !loaded.settings.aiModel) {
      throw new TradingError('AI_NOT_CONFIGURED', 'Turn on the trading advisor and set a local OpenAI-compatible base URL and model. No order was placed.')
    }
    const mode = parseMode(input.mode ?? 'paper')
    const kind = input.kind === 'trade' || input.kind === 'portfolio' || input.kind === 'setup' ? input.kind : 'portfolio'
    const book = bookOf(loaded, mode)
    const symbols = book.account.positions.map(position => position.symbol)
    const { quotes } = await quotesFor(symbols, services)
    const portfolio = presentPortfolio(book, marksFrom(quotes))
    let proposed: Record<string, unknown> | null = null
    if (input.order) {
      const draft = parseOrderDraft(input.order)
      const quote = await services.fetchQuote(draft.symbol)
      proposed = {
        ...buildPreview(book, draft, quote, scheduleOf(loaded.settings), services.broker),
        executed: false,
      }
    }
    const facts = buildAdviceFacts({
      mode,
      kind,
      portfolio: portfolio as unknown as Record<string, unknown>,
      proposedOrder: proposed,
      note: typeof input.note === 'string' ? input.note : '',
    })
    const commentary = await requestAdvice({
      baseUrl: loaded.settings.aiBaseUrl,
      model: loaded.settings.aiModel,
      apiKey: loaded.settings.aiApiKey || undefined,
      facts,
      fetchImpl: services.fetchImpl,
    })
    return { commentary, disclaimer: ADVISORY_DISCLAIMER, executed: false }
  })
}
