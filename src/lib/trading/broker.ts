import type { FillEconomics, OrderType, Side, TradingMode } from './types'

export interface BrokerIntent {
  mode: 'live'
  symbol: string
  side: Side
  orderType: OrderType
  planned: FillEconomics | null
}

export type BrokerDecision =
  | { ok: false; code: string; message: string }
  | { ok: true; execution: 'simulate' }
  | { ok: true; execution: 'reported'; economics: FillEconomics }

/**
 * Exchange gateway used only by the live engine.
 * Paper trading never calls this.
 */
export interface BrokerGateway {
  readonly name: string
  readonly configured: boolean
  readonly implemented: boolean
  authorize(intent: BrokerIntent): BrokerDecision
}

/**
 * Future Coinbase Advanced Trade adapter.
 * The signed call would be POST /api/v3/brokerage/orders.
 * This build does not load API credentials and does not call the network,
 * so a live order cannot leave the machine.
 */
export class CoinbaseAdvancedTradeBroker implements BrokerGateway {
  readonly name = 'coinbase-advanced-trade'

  get configured(): boolean {
    return false
  }

  get implemented(): boolean {
    return false
  }

  authorize(intent: BrokerIntent): BrokerDecision {
    if (intent.mode !== 'live') {
      return {
        ok: false,
        code: 'LIVE_ROUTE_REJECTED',
        message: 'The live broker refused an order that was not marked live. No order was sent.',
      }
    }
    if (!this.configured) {
      return {
        ok: false,
        code: 'LIVE_UNCONFIGURED',
        message: 'Live trading has no broker credentials. No order was sent.',
      }
    }
    return this.transmit(intent)
  }

  protected transmit(_intent: BrokerIntent): BrokerDecision {
    return {
      ok: false,
      code: 'LIVE_BROKER_NOT_IMPLEMENTED',
      message: 'Live order routing is not enabled in this build. No order was sent.',
    }
  }
}

export function productionBroker(): BrokerGateway {
  return new CoinbaseAdvancedTradeBroker()
}

export function brokerForMode(mode: TradingMode, broker: BrokerGateway): BrokerGateway | null {
  return mode === 'live' ? broker : null
}
