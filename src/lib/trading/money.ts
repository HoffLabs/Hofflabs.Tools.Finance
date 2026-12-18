import { TradingError } from './errors'

/** 1 unit = 100,000,000 micros. Prices, quantities, and USD amounts share this scale. */
export const MICROS = 100_000_000n

const MAX_MICROS = 1_000_000_000n * MICROS

export function divRound(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new TradingError('INVALID_AMOUNT', 'Cannot divide by zero.')
  }
  const negative = numerator < 0n
  const magnitude = negative ? -numerator : numerator
  const quotient = (magnitude + denominator / 2n) / denominator
  return negative ? -quotient : quotient
}

export function decimalToMicros(input: string, mode: 'strict8' | 'round8', allowZero = false): bigint {
  const trimmed = input.trim()
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new TradingError('INVALID_AMOUNT', 'Enter a positive number.')
  }
  if (trimmed.length > 40) {
    throw new TradingError('INVALID_AMOUNT', 'That number is too long.')
  }

  const [whole, fraction = ''] = trimmed.split('.')
  let micros: bigint
  if (fraction.length <= 8) {
    micros = BigInt(whole) * MICROS + BigInt((fraction + '00000000').slice(0, 8))
  } else if (mode === 'strict8') {
    throw new TradingError('INVALID_AMOUNT', 'Use at most 8 decimal places.')
  } else {
    const head = fraction.slice(0, 8)
    micros = BigInt(whole) * MICROS + BigInt(head)
    if (fraction[8] >= '5') micros += 1n
  }

  if (micros > MAX_MICROS) {
    throw new TradingError('INVALID_AMOUNT', 'That amount is above the supported maximum.')
  }
  if (micros === 0n && !allowZero) {
    throw new TradingError('INVALID_AMOUNT', 'Amount must be greater than zero.')
  }
  return micros
}

export function microsToDecimal(value: bigint): string {
  const negative = value < 0n
  const magnitude = negative ? -value : value
  const whole = magnitude / MICROS
  const fraction = (magnitude % MICROS).toString().padStart(8, '0').replace(/0+$/, '')
  const body = fraction ? `${whole.toString()}.${fraction}` : whole.toString()
  return negative ? `-${body}` : body
}

export function formatUsdMicros(value: bigint): string {
  const negative = value < 0n
  const cents = divRound(negative ? -value : value, 1_000_000n)
  const dollars = cents / 100n
  const remainder = (cents % 100n).toString().padStart(2, '0')
  const grouped = dollars.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${negative ? '-' : ''}$${grouped}.${remainder}`
}

export function signOf(value: bigint): -1 | 0 | 1 {
  if (value < 0n) return -1
  if (value > 0n) return 1
  return 0
}

export function feePercentToBps(input: string): number {
  const trimmed = input.trim()
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
    throw new TradingError('INVALID_FEE', 'Fee percent uses at most 2 decimal places (0.01% = 1 bp).')
  }
  const micros = decimalToMicros(trimmed, 'strict8', true)
  const bps = micros * 100n / MICROS
  if (bps > 1_000n) {
    throw new TradingError('INVALID_FEE', 'Fee percent cannot exceed 10%.')
  }
  return Number(bps)
}

export function bpsToPercentString(bps: number): string {
  const whole = Math.trunc(bps / 100)
  const fraction = Math.abs(bps % 100)
  return `${whole}.${fraction.toString().padStart(2, '0')}`
}

export function parseBps(input: string, max: number, label: string): number {
  const trimmed = input.trim()
  if (!/^\d+$/.test(trimmed)) {
    throw new TradingError('INVALID_BPS', `${label} must be a whole number of basis points.`)
  }
  const value = Number(trimmed)
  if (value > max) {
    throw new TradingError('INVALID_BPS', `${label} cannot exceed ${max} bps.`)
  }
  return value
}
