import { TradingError } from './errors'
import { divRound, MICROS } from './money'
import type { FeeSchedule, FillEconomics, OrderDraft, Quote, Side } from './types'

export interface RestingPlan {
  limitPriceMicros: bigint
  quantityMicros: bigint
  makerFeeBps: number
  reservedCostMicros: bigint
}

export type OrderPlan =
  | { kind: 'fill'; economics: FillEconomics; notes: string[] }
  | { kind: 'rest'; resting: RestingPlan; notes: string[] }

export function assertSchedule(schedule: FeeSchedule): void {
  const checks: Array<[string, number, number]> = [
    ['Maker fee', schedule.makerFeeBps, 1_000],
    ['Taker fee', schedule.takerFeeBps, 1_000],
    ['Slippage', schedule.slippageBps, 500],
  ]
  for (const [label, value, max] of checks) {
    if (!Number.isInteger(value) || value < 0 || value > max) {
      throw new TradingError('INVALID_FEE', `${label} must be a whole number of basis points from 0 to ${max}.`)
    }
  }
}

export function quantityFromNotional(notionalMicros: bigint, priceMicros: bigint): bigint {
  if (priceMicros <= 0n) {
    throw new TradingError('QUOTE_UNAVAILABLE', 'A live price is required to size this order.')
  }
  const quantity = divRound(notionalMicros * MICROS, priceMicros)
  if (quantity <= 0n) {
    throw new TradingError('AMOUNT_TOO_SMALL', 'That notional is too small for the current price.')
  }
  return quantity
}

function touchPrice(side: Side, quote: Quote): bigint {
  const price = side === 'buy' ? quote.askMicros : quote.bidMicros
  if (price <= 0n) {
    throw new TradingError('QUOTE_UNAVAILABLE', 'The quote is missing a bid or ask.')
  }
  return price
}

function slippedPrice(side: Side, referenceMicros: bigint, slippageBps: number): bigint {
  const factor = side === 'buy' ? 10_000n + BigInt(slippageBps) : 10_000n - BigInt(slippageBps)
  if (factor <= 0n) {
    throw new TradingError('SLIPPAGE_TOO_HIGH', 'Slippage is too high to price a sell.')
  }
  const price = divRound(referenceMicros * factor, 10_000n)
  if (price <= 0n) {
    throw new TradingError('SLIPPAGE_TOO_HIGH', 'Slippage wiped out the fill price.')
  }
  return price
}

function feeMicros(grossMicros: bigint, feeBps: number): bigint {
  return divRound(grossMicros * BigInt(feeBps), 10_000n)
}

export function buildEconomics(input: {
  side: Side
  liquidity: 'maker' | 'taker'
  feeBps: number
  fillPriceMicros: bigint
  quantityMicros: bigint
  referenceMicros: bigint
}): FillEconomics {
  if (input.quantityMicros <= 0n || input.fillPriceMicros <= 0n) {
    throw new TradingError('AMOUNT_TOO_SMALL', 'Quantity and price must be greater than zero.')
  }
  const grossMicros = divRound(input.quantityMicros * input.fillPriceMicros, MICROS)
  if (grossMicros <= 0n) {
    throw new TradingError('AMOUNT_TOO_SMALL', 'That order rounds down to zero.')
  }
  const fee = feeMicros(grossMicros, input.feeBps)
  const priceGap = input.fillPriceMicros >= input.referenceMicros
    ? input.fillPriceMicros - input.referenceMicros
    : input.referenceMicros - input.fillPriceMicros
  const slippage = divRound(priceGap * input.quantityMicros, MICROS)
  const slippageBps = input.referenceMicros === 0n ? 0 : Number(divRound(priceGap * 10_000n, input.referenceMicros))
  const netMicros = input.side === 'buy' ? -(grossMicros + fee) : grossMicros - fee
  return {
    side: input.side,
    liquidity: input.liquidity,
    feeBps: input.feeBps,
    slippageBps,
    fillPriceMicros: input.fillPriceMicros,
    quantityMicros: input.quantityMicros,
    grossMicros,
    feeMicros: fee,
    slippageMicros: slippage,
    netMicros,
    referenceMicros: input.referenceMicros,
  }
}

export function assertEconomicsConsistent(economics: FillEconomics): void {
  const gross = divRound(economics.quantityMicros * economics.fillPriceMicros, MICROS)
  if (gross !== economics.grossMicros) {
    throw new TradingError('BROKER_FILL_MISMATCH', 'Broker fill gross did not match price × quantity. The order was not applied.')
  }
  const net = economics.side === 'buy'
    ? -(economics.grossMicros + economics.feeMicros)
    : economics.grossMicros - economics.feeMicros
  if (net !== economics.netMicros) {
    throw new TradingError('BROKER_FILL_MISMATCH', 'Broker fill net did not match gross and fees. The order was not applied.')
  }
  if (economics.feeMicros < 0n || economics.slippageMicros < 0n || economics.quantityMicros <= 0n) {
    throw new TradingError('BROKER_FILL_MISMATCH', 'Broker fill amounts were invalid. The order was not applied.')
  }
}

function resolveQuantity(order: OrderDraft, priceMicros: bigint): bigint {
  if (order.quantityMicros != null && order.notionalMicros != null) {
    throw new TradingError('INVALID_AMOUNT', 'Provide either a quantity or a notional, not both.')
  }
  if (order.quantityMicros != null) {
    if (order.quantityMicros <= 0n) throw new TradingError('INVALID_AMOUNT', 'Quantity must be greater than zero.')
    return order.quantityMicros
  }
  if (order.notionalMicros != null) {
    if (order.notionalMicros <= 0n) throw new TradingError('INVALID_AMOUNT', 'Notional must be greater than zero.')
    return quantityFromNotional(order.notionalMicros, priceMicros)
  }
  throw new TradingError('INVALID_AMOUNT', 'Enter a quantity or a USD notional.')
}

export function planOrder(order: OrderDraft, quote: Quote, schedule: FeeSchedule): OrderPlan {
  assertSchedule(schedule)
  if (quote.symbol !== order.symbol) {
    throw new TradingError('QUOTE_MISMATCH', 'The quote is for a different pair.')
  }

  const reference = touchPrice(order.side, quote)
  if (order.orderType === 'market') {
    const fillPrice = slippedPrice(order.side, reference, schedule.slippageBps)
    const quantity = resolveQuantity(order, fillPrice)
    const economics = buildEconomics({
      side: order.side,
      liquidity: 'taker',
      feeBps: schedule.takerFeeBps,
      fillPriceMicros: fillPrice,
      quantityMicros: quantity,
      referenceMicros: reference,
    })
    return {
      kind: 'fill',
      economics,
      notes: [
        order.side === 'buy'
          ? 'Market buy crosses the ask and pays the taker fee.'
          : 'Market sell hits the bid and pays the taker fee.',
        `Estimated slippage is ${schedule.slippageBps} bps versus the touch price.`,
      ],
    }
  }

  if (order.limitPriceMicros == null || order.limitPriceMicros <= 0n) {
    throw new TradingError('INVALID_LIMIT', 'Limit orders need a limit price.')
  }
  const limit = order.limitPriceMicros
  const slipped = slippedPrice(order.side, reference, schedule.slippageBps)
  const marketable = order.side === 'buy' ? limit >= reference : limit <= reference
  if (!marketable) {
    const quantity = resolveQuantity(order, limit)
    const gross = divRound(quantity * limit, MICROS)
    if (gross <= 0n) throw new TradingError('AMOUNT_TOO_SMALL', 'That order rounds down to zero.')
    const fee = feeMicros(gross, schedule.makerFeeBps)
    return {
      kind: 'rest',
      resting: {
        limitPriceMicros: limit,
        quantityMicros: quantity,
        makerFeeBps: schedule.makerFeeBps,
        reservedCostMicros: order.side === 'buy' ? gross + fee : 0n,
      },
      notes: [
        order.side === 'buy'
          ? 'Limit is below the ask, so the order rests. If it fills, it pays the maker fee and no extra slippage.'
          : 'Limit is above the bid, so the order rests. If it fills, it pays the maker fee and no extra slippage.',
        'Cash or quantity for this order is reserved until it fills or you cancel it.',
      ],
    }
  }

  const fillPrice = order.side === 'buy'
    ? (limit < slipped ? limit : slipped)
    : (limit > slipped ? limit : slipped)
  const quantity = resolveQuantity(order, fillPrice)
  const economics = buildEconomics({
    side: order.side,
    liquidity: 'taker',
    feeBps: schedule.takerFeeBps,
    fillPriceMicros: fillPrice,
    quantityMicros: quantity,
    referenceMicros: reference,
  })
  return {
    kind: 'fill',
    economics,
    notes: [
      'This limit crosses the spread, so it takes liquidity and pays the taker fee.',
      'The fill price is the slipped touch, capped by your limit.',
    ],
  }
}

export function planRestingFill(order: { side: Side; qtyMicros: bigint; limitPriceMicros: bigint; makerFeeBps: number; symbol: string }, quote: Quote): FillEconomics | null {
  if (quote.symbol !== order.symbol || quote.stale) return null
  if (order.side === 'buy') {
    if (quote.askMicros <= 0n || quote.askMicros > order.limitPriceMicros) return null
  } else if (quote.bidMicros <= 0n || quote.bidMicros < order.limitPriceMicros) return null

  return buildEconomics({
    side: order.side,
    liquidity: 'maker',
    feeBps: order.makerFeeBps,
    fillPriceMicros: order.limitPriceMicros,
    quantityMicros: order.qtyMicros,
    referenceMicros: order.limitPriceMicros,
  })
}
