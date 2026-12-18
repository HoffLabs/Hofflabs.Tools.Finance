import { MICROS } from './money'

/**
 * Coinbase Advanced Trade US introductory spot fees.
 * Coinbase's September 16, 2026 fee update lists the US entry tier as
 * 0.50% maker and 0.90% taker. Advanced itself does not add a spread;
 * the 5 bp slippage default models a small market-order walk of the book
 * on liquid USD pairs and is not a Coinbase charge.
 */
export const COINBASE_ADVANCED_US_INTRO = {
  makerFeeBps: 50,
  takerFeeBps: 90,
  slippageBps: 5,
} as const

export const DEFAULT_PAPER_BALANCE_MICROS = 10_000n * MICROS

export const DEFAULT_PAIRS = [
  'BTC-USD',
  'ETH-USD',
  'SOL-USD',
  'XRP-USD',
  'DOGE-USD',
  'ADA-USD',
  'AVAX-USD',
  'LINK-USD',
  'LTC-USD',
  'BCH-USD',
] as const

export const PHRASES = {
  enableLive: 'ENABLE LIVE TRADING',
  armLive: 'ARM LIVE TRADING',
  placeLive: 'PLACE LIVE ORDER',
  resetPaper: 'RESET PAPER ACCOUNT',
} as const

export const ISOLATION_NOTE =
  'Paper and live keep separate cash, positions, orders, and fills. One engine can run alone, or both can run together.'

export const ADVISORY_DISCLAIMER =
  'Advisory only. This assistant cannot place, cancel, or change orders. Fees, P&L, and risk checks come from the trading engine.'

export const AI_MODEL_EXAMPLE = 'qwen4:35b-a3b'
export const AI_URL_EXAMPLE = 'http://127.0.0.1:11434'
