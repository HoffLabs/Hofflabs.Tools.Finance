"use client"

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useToast } from '@/app/components/ToastProvider'
import { AI_MODEL_EXAMPLE, AI_URL_EXAMPLE, DEFAULT_PAIRS, ISOLATION_NOTE, PHRASES } from '@/lib/trading/defaults'
import type { PortfolioView, PreviewView, QuoteView, SettingsView, TradingStateView } from '@/lib/trading/present'

type Mode = 'paper' | 'live'
type Side = 'buy' | 'sell'
type OrderType = 'market' | 'limit'
type AmountMode = 'quantity' | 'notional'

interface PhraseRequest {
  title: string
  message: string
  phrase: string
  confirmLabel: string
  onConfirm: () => Promise<void>
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok || body.success === false) {
    throw new Error(body.error || 'Request failed')
  }
  return body.data as T
}

function tone(sign: -1 | 0 | 1 | undefined) {
  if (sign === 1) return 'text-emerald-400'
  if (sign === -1) return 'text-rose-400'
  return 'text-foreground'
}

function formatWhen(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export default function TradingClient() {
  const toast = useToast()
  const [state, setState] = useState<TradingStateView | null>(null)
  const [loading, setLoading] = useState(true)
  const [mode, setMode] = useState<Mode>('paper')
  const [symbol, setSymbol] = useState('BTC-USD')
  const [side, setSide] = useState<Side>('buy')
  const [orderType, setOrderType] = useState<OrderType>('market')
  const [amountMode, setAmountMode] = useState<AmountMode>('notional')
  const [amount, setAmount] = useState('')
  const [limitPrice, setLimitPrice] = useState('')
  const [quote, setQuote] = useState<QuoteView | null>(null)
  const [quoteError, setQuoteError] = useState<string | null>(null)
  const [preview, setPreview] = useState<PreviewView | null>(null)
  const [previewKey, setPreviewKey] = useState('')
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [advice, setAdvice] = useState<string | null>(null)
  const [adviceDisclaimer, setAdviceDisclaimer] = useState<string | null>(null)
  const [phrase, setPhrase] = useState<PhraseRequest | null>(null)
  const [typedPhrase, setTypedPhrase] = useState('')
  const [settingsForm, setSettingsForm] = useState<SettingsView | null>(null)

  const load = useCallback(async () => {
    const next = await api<TradingStateView>('/api/trading/state')
    setState(next)
    setSettingsForm(current => current ?? next.settings)
    return next
  }, [])

  useEffect(() => {
    load()
      .catch(error => toast(error instanceof Error ? error.message : 'Could not load trading', 'error'))
      .finally(() => setLoading(false))
  }, [load, toast])

  useEffect(() => {
    let cancelled = false
    setQuote(null)
    setQuoteError(null)
    api<QuoteView>(`/api/trading/quotes?symbol=${encodeURIComponent(symbol)}`)
      .then(next => { if (!cancelled) setQuote(next) })
      .catch(error => { if (!cancelled) setQuoteError(error instanceof Error ? error.message : 'Quote unavailable') })
    return () => { cancelled = true }
  }, [symbol])

  const orderKey = `${mode}|${symbol}|${side}|${orderType}|${amountMode}|${amount}|${limitPrice}`

  useEffect(() => {
    if (!amount.trim()) {
      setPreview(null)
      setPreviewKey('')
      setPreviewError(null)
      return
    }
    let cancelled = false
    const handle = window.setTimeout(() => {
      const payload: Record<string, string> = { mode, symbol, side, orderType }
      if (amountMode === 'quantity') payload.quantity = amount
      else payload.notional = amount
      if (orderType === 'limit') payload.limitPrice = limitPrice
      api<PreviewView>('/api/trading/preview', { method: 'POST', body: JSON.stringify(payload) })
        .then(next => {
          if (cancelled) return
          setPreview(next)
          setPreviewKey(orderKey)
          setPreviewError(null)
        })
        .catch(error => {
          if (cancelled) return
          setPreview(null)
          setPreviewKey('')
          setPreviewError(error instanceof Error ? error.message : 'Could not estimate this order')
        })
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(handle)
    }
  }, [amount, amountMode, limitPrice, mode, orderKey, orderType, side, symbol])

  const portfolio = state?.portfolios[mode]
  const engine = state?.engines[mode]
  const ledger = state?.ledger[mode] ?? []
  const previewMatches = preview != null && previewKey === orderKey
  const canPlace = Boolean(previewMatches && preview?.canSubmit && !busy)

  const askPhrase = (request: PhraseRequest) => {
    setTypedPhrase('')
    setPhrase(request)
  }

  const refresh = async (message?: string) => {
    await load()
    if (message) toast(message, 'success')
  }

  const placeOrder = async (confirmationPhrase?: string) => {
    setBusy(true)
    try {
      const payload: Record<string, string> = { mode, symbol, side, orderType }
      if (amountMode === 'quantity') payload.quantity = amount
      else payload.notional = amount
      if (orderType === 'limit') payload.limitPrice = limitPrice
      if (confirmationPhrase) payload.confirmationPhrase = confirmationPhrase
      const result = await api<{ message: string }>('/api/trading/orders', { method: 'POST', body: JSON.stringify(payload) })
      setAdvice(null)
      await refresh(result.message)
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Order was not placed', 'error')
    } finally {
      setBusy(false)
    }
  }

  const askAdvisor = async (kind: 'trade' | 'portfolio') => {
    setBusy(true)
    try {
      const order = kind === 'trade' ? {
        symbol,
        side,
        orderType,
        quantity: amountMode === 'quantity' ? amount : '',
        notional: amountMode === 'notional' ? amount : '',
        limitPrice,
      } : null
      const result = await api<{ commentary: string; disclaimer: string }>('/api/trading/advise', {
        method: 'POST',
        body: JSON.stringify({ mode, kind, order }),
      })
      setAdvice(result.commentary)
      setAdviceDisclaimer(result.disclaimer)
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Advisor unavailable', 'error')
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return <div className="p-6 lg:p-8"><div className="glass-card p-6 text-sm text-muted-foreground">Loading the trading desk…</div></div>
  }
  if (!state || !portfolio || !engine || !settingsForm) {
    return <div className="p-6 lg:p-8"><div className="glass-card p-6 text-sm text-rose-400">Trading is unavailable right now.</div></div>
  }

  return (
    <div className="min-w-0 max-w-full space-y-6 p-4 animate-fade-in-up sm:p-6 lg:p-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold text-foreground">Trading</h1>
            <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-1 text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-emerald-300">
              Paper trading · default
            </span>
          </div>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground/80">{ISOLATION_NOTE}</p>
        </div>
        <div className="inline-flex rounded-xl border border-border/10 bg-foreground/5 p-1">
          {(['paper', 'live'] as const).map(item => (
            <button
              key={item}
              type="button"
              onClick={() => { setMode(item); setAdvice(null) }}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition ${mode === item ? (item === 'paper' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300') : 'text-muted-foreground hover:text-foreground'}`}
            >
              {item === 'paper' ? 'Paper' : 'Live'}
            </button>
          ))}
        </div>
      </header>

      <div className={`rounded-xl border px-4 py-3 text-sm ${mode === 'paper' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100' : 'border-rose-500/40 bg-rose-500/10 text-rose-100'}`}>
        {mode === 'paper'
          ? 'Paper trading is the default. Orders fill against live public prices with virtual cash. Nothing is sent to an exchange.'
          : (engine.blockReason ?? 'Live orders are blocked. Nothing is sent to an exchange.')}
      </div>

      <section className="grid min-w-0 gap-4 lg:grid-cols-2">
        <EngineCard
          title="Paper engine"
          enabled={state.engines.paper.enabled}
          detail={state.engines.paper.enabled ? 'Running · virtual funds' : 'Off'}
          cash={state.portfolios.paper.cash.display}
          tone="paper"
          onToggle={async enabled => {
            try {
              await api('/api/trading/engines', { method: 'POST', body: JSON.stringify({ mode: 'paper', enabled }) })
              await refresh(enabled ? 'Paper trading is on.' : 'Paper trading is off. Open paper orders can still be cancelled.')
            } catch (error) {
              toast(error instanceof Error ? error.message : 'Could not update paper trading', 'error')
            }
          }}
        />
        <EngineCard
          title="Live engine"
          enabled={state.engines.live.enabled}
          armed={state.engines.live.armed}
          detail={state.engines.live.blockReason ?? 'Ready'}
          cash={state.portfolios.live.cash.display}
          tone="live"
          onToggle={enabled => {
            if (!enabled) {
              void api('/api/trading/engines', { method: 'POST', body: JSON.stringify({ mode: 'live', enabled: false }) })
                .then(() => refresh('Live trading is disabled and disarmed.'))
                .catch(error => toast(error instanceof Error ? error.message : 'Could not update live trading', 'error'))
              return
            }
            askPhrase({
              title: 'Enable live trading',
              message: 'This only unlocks the live engine. Orders still cannot be sent until a broker adapter is configured, the engine is armed, and you confirm each order.',
              phrase: PHRASES.enableLive,
              confirmLabel: 'Enable live engine',
              onConfirm: async () => {
                await api('/api/trading/engines', { method: 'POST', body: JSON.stringify({ mode: 'live', enabled: true, confirmationPhrase: PHRASES.enableLive }) })
                await refresh('Live engine enabled. Orders remain blocked.')
              },
            })
          }}
          onArm={armed => {
            if (!armed) {
              void api('/api/trading/engines', { method: 'POST', body: JSON.stringify({ mode: 'live', armed: false }) })
                .then(() => refresh('Live engine disarmed.'))
                .catch(error => toast(error instanceof Error ? error.message : 'Could not disarm live trading', 'error'))
              return
            }
            askPhrase({
              title: 'Arm live trading',
              message: 'Arming is a second lock. This build still has no brokerage connection, so arming cannot transmit an order.',
              phrase: PHRASES.armLive,
              confirmLabel: 'Arm live engine',
              onConfirm: async () => {
                await api('/api/trading/engines', { method: 'POST', body: JSON.stringify({ mode: 'live', armed: true, confirmationPhrase: PHRASES.armLive }) })
                await refresh('Live engine armed. Routing is still blocked.')
              },
            })
          }}
        />
      </section>

      <PortfolioPanel
        portfolio={portfolio}
        onCancel={async orderId => {
          try {
            await api('/api/trading/orders/cancel', { method: 'POST', body: JSON.stringify({ mode, orderId }) })
            await refresh('Order cancelled.')
          } catch (error) {
            toast(error instanceof Error ? error.message : 'Could not cancel that order', 'error')
          }
        }}
      />

      {state.quoteWarnings.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
          {state.quoteWarnings.map(warning => <p key={warning.symbol}>{warning.symbol}: {warning.message}</p>)}
        </div>
      )}

      <section className="grid min-w-0 max-w-full gap-4">
        <div className="glass-card min-w-0 max-w-full space-y-4 p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-foreground">Order ticket</h2>
            <span className="text-xs uppercase tracking-wider text-muted-foreground">{mode === 'paper' ? 'Paper' : 'Live · blocked'}</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs text-muted-foreground">
              Pair
              <select className="select-dark mt-1 w-full" value={(DEFAULT_PAIRS as readonly string[]).includes(symbol) ? symbol : 'custom'} onChange={event => { if (event.target.value !== 'custom') setSymbol(event.target.value) }}>
                {DEFAULT_PAIRS.map(pair => <option key={pair} value={pair}>{pair}</option>)}
                <option value="custom">Other</option>
              </select>
            </label>
            <label className="block text-xs text-muted-foreground">
              Symbol
              <input className="input-dark mt-1" value={symbol} onChange={event => setSymbol(event.target.value.toUpperCase())} placeholder="BTC-USD" />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Segmented value={side} options={[['buy', 'Buy'], ['sell', 'Sell']]} onChange={value => setSide(value as Side)} />
            <Segmented value={orderType} options={[['market', 'Market'], ['limit', 'Limit']]} onChange={value => setOrderType(value as OrderType)} />
            <Segmented value={amountMode} options={[['notional', 'USD'], ['quantity', 'Amount']]} onChange={value => setAmountMode(value as AmountMode)} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs text-muted-foreground">
              {amountMode === 'notional' ? 'Notional (USD)' : 'Quantity'}
              <input className="input-dark mt-1" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} placeholder={amountMode === 'notional' ? '100.00' : '0.01'} />
            </label>
            {orderType === 'limit' && (
              <label className="block text-xs text-muted-foreground">
                Limit price
                <input className="input-dark mt-1" inputMode="decimal" value={limitPrice} onChange={event => setLimitPrice(event.target.value)} placeholder="0.00" />
              </label>
            )}
          </div>
          <QuoteStrip quote={quote} error={quoteError} onRefresh={() => {
            setQuoteError(null)
            api<QuoteView>(`/api/trading/quotes?symbol=${encodeURIComponent(symbol)}`)
              .then(setQuote)
              .catch(error => setQuoteError(error instanceof Error ? error.message : 'Quote unavailable'))
          }} />
          {previewError && <p className="text-sm text-rose-400">{previewError}</p>}
          {previewMatches && preview && <PreviewCard preview={preview} />}
          {!engine.canTrade && <p className="text-sm text-amber-200">{engine.blockReason}</p>}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={canPlace ? 'btn-primary text-sm' : 'cursor-not-allowed rounded-lg border border-border/10 bg-muted/50 px-4 py-2.5 text-sm font-medium text-muted-foreground'}
              disabled={!canPlace}
              onClick={() => {
                if (mode === 'live') {
                  askPhrase({
                    title: 'Place live order',
                    message: 'Live orders stay here unless every lock is open and a broker adapter accepts the order. This build does not send one.',
                    phrase: PHRASES.placeLive,
                    confirmLabel: 'Submit live order',
                    onConfirm: () => placeOrder(PHRASES.placeLive),
                  })
                  return
                }
                void placeOrder()
              }}
            >
              {busy ? 'Working…' : mode === 'live' ? (engine.canTrade ? 'Place live order' : 'Live orders blocked') : preview?.kind === 'rest' ? 'Place resting paper order' : 'Place paper order'}
            </button>
            <button type="button" className="btn-ghost border border-border/10 text-sm" disabled={busy || !previewMatches} onClick={() => void askAdvisor('trade')}>
              Review this order
            </button>
            <button type="button" className="btn-ghost border border-border/10 text-sm" disabled={busy} onClick={() => void askAdvisor('portfolio')}>
              Comment on portfolio
            </button>
          </div>
          {advice && (
            <div className="rounded-xl border border-border/10 bg-foreground/5 p-4">
              <p className="text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-amber-200">Advisory only</p>
              <p className="mt-2 text-sm text-foreground/90 whitespace-pre-wrap">{advice}</p>
              {adviceDisclaimer && <p className="mt-2 text-xs text-muted-foreground">{adviceDisclaimer}</p>}
            </div>
          )}
        </div>
        <Ledger fills={ledger} />
      </section>

      <SettingsPanel
        form={settingsForm}
        baseline={state.portfolios.paper.startingBalance.display}
        onChange={setSettingsForm}
        onSave={async () => {
          try {
            await api('/api/trading/settings', { method: 'PUT', body: JSON.stringify(settingsForm) })
            const next = await load()
            setSettingsForm(next.settings)
            toast('Trading settings saved.', 'success')
          } catch (error) {
            toast(error instanceof Error ? error.message : 'Could not save settings', 'error')
          }
        }}
        onReset={() => askPhrase({
          title: 'Reset paper account',
          message: 'This clears paper positions, open orders, and fills, then restores virtual cash to the starting balance. The live ledger is left alone.',
          phrase: PHRASES.resetPaper,
          confirmLabel: 'Reset paper',
          onConfirm: async () => {
            await api('/api/trading/reset', { method: 'POST', body: JSON.stringify({ confirmationPhrase: PHRASES.resetPaper }) })
            const next = await load()
            setSettingsForm(next.settings)
            setMode('paper')
            toast('Paper account reset.', 'success')
          },
        })}
      />

      {phrase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] backdrop-blur-[3px]" onClick={() => setPhrase(null)}>
          <div className="glass-thick w-full max-w-md rounded-2xl p-6 mx-4" onClick={event => event.stopPropagation()}>
            <h3 className="text-base font-semibold text-foreground">{phrase.title}</h3>
            <p className="mt-2 text-sm text-muted-foreground">{phrase.message}</p>
            <p className="mt-4 text-xs uppercase tracking-wider text-muted-foreground">Type {phrase.phrase}</p>
            <input className="input-dark mt-2" value={typedPhrase} onChange={event => setTypedPhrase(event.target.value)} autoFocus />
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className="btn-ghost text-sm" onClick={() => setPhrase(null)}>Cancel</button>
              <button
                type="button"
                className="btn-danger text-sm"
                disabled={typedPhrase.trim() !== phrase.phrase}
                onClick={() => {
                  const action = phrase.onConfirm
                  setPhrase(null)
                  void action().catch(error => toast(error instanceof Error ? error.message : 'That action was not applied', 'error'))
                }}
              >
                {phrase.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Segmented({ value, options, onChange }: { value: string; options: Array<[string, string]>; onChange: (value: string) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-border/10 bg-foreground/5 p-0.5">
      {options.map(([id, label]) => (
        <button key={id} type="button" onClick={() => onChange(id)} className={`rounded-md px-3 py-1.5 text-xs font-medium ${value === id ? 'bg-foreground/10 text-foreground' : 'text-muted-foreground'}`}>
          {label}
        </button>
      ))}
    </div>
  )
}

function EngineCard({ title, enabled, armed, detail, cash, tone, onToggle, onArm }: {
  title: string
  enabled: boolean
  armed?: boolean
  detail: string
  cash: string
  tone: Mode
  onToggle: (enabled: boolean) => void
  onArm?: (armed: boolean) => void
}) {
  return (
    <div className={`glass-card min-w-0 p-5 ${tone === 'live' ? 'border-rose-500/20' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          <p className={`mt-1 text-xs ${tone === 'paper' ? 'text-emerald-300' : 'text-rose-200'}`}>{detail}</p>
        </div>
        <button type="button" role="switch" aria-checked={enabled} onClick={() => onToggle(!enabled)} className={`relative h-6 w-11 rounded-full transition ${enabled ? 'bg-emerald-500' : 'bg-muted'}`}>
          <span className={`absolute top-1 h-4 w-4 rounded-full bg-white transition ${enabled ? 'left-6' : 'left-1'}`} />
        </button>
      </div>
      <p className="mt-4 text-[0.65rem] uppercase tracking-wider text-muted-foreground">Ledger cash</p>
      <p className="text-xl font-semibold text-foreground">{cash}</p>
      {onArm && (
        <button type="button" className="btn-ghost mt-3 border border-border/10 text-xs" disabled={!enabled} onClick={() => onArm(!armed)}>
          {armed ? 'Disarm live engine' : 'Arm live engine'}
        </button>
      )}
    </div>
  )
}

function Stat({ label, value, sign }: { label: string; value: string; sign?: -1 | 0 | 1 }) {
  return (
    <div className="rounded-xl border border-border/10 bg-foreground/5 p-3">
      <p className="text-[0.65rem] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={`mt-1 text-lg font-semibold ${tone(sign)}`}>{value}</p>
    </div>
  )
}

function PortfolioPanel({ portfolio, onCancel }: { portfolio: PortfolioView; onCancel: (id: string) => Promise<void> }) {
  const stats = useMemo(() => [
    ['Cash', portfolio.cash],
    ['Equity', portfolio.equity],
    ['Unrealized P&L', portfolio.unrealizedPnl],
    ['Realized P&L', portfolio.realizedPnl],
    ['Fees paid', portfolio.totalFees],
    ['Net return', portfolio.netReturn],
  ] as const, [portfolio])
  return (
    <section className="glass-card min-w-0 max-w-full space-y-4 p-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">{portfolio.mode === 'paper' ? 'Paper portfolio' : 'Live portfolio'}</h2>
        <p className="text-sm text-muted-foreground">
          {portfolio.netReturnPercent ? `Net return ${portfolio.netReturnPercent}` : 'Net return waiting on marks'}
          {portfolio.equityPartial ? ' · marks incomplete' : ''}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {stats.map(([label, money]) => (
          <Stat key={label} label={label} value={money?.display ?? '—'} sign={money?.sign} />
        ))}
      </div>
      <p className="text-xs text-muted-foreground sm:hidden">Scroll sideways for cost, value, and P&amp;L.</p>
      <div className="max-w-full min-w-0 overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="text-[0.65rem] uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="py-2 pr-3 font-medium">Symbol</th>
              <th className="py-2 pr-3 font-medium">Quantity</th>
              <th className="py-2 pr-3 font-medium">Avg cost</th>
              <th className="py-2 pr-3 font-medium">Mark</th>
              <th className="py-2 pr-3 font-medium">Value</th>
              <th className="py-2 pr-3 font-medium">Unrealized</th>
              <th className="py-2 font-medium">Weight</th>
            </tr>
          </thead>
          <tbody>
            {portfolio.positions.length === 0 && (
              <tr><td colSpan={7} className="py-4 text-muted-foreground">No open positions.</td></tr>
            )}
            {portfolio.positions.map(position => (
              <tr key={position.symbol} className="border-t border-border/10">
                <td className="py-2 pr-3 font-medium">{position.symbol}</td>
                <td className="py-2 pr-3">{position.quantity.display}</td>
                <td className="py-2 pr-3">{position.averageCost.display}</td>
                <td className="py-2 pr-3">{position.mark?.display ?? '—'}</td>
                <td className="py-2 pr-3">{position.marketValue?.display ?? '—'}</td>
                <td className={`py-2 pr-3 ${tone(position.unrealizedPnl?.sign)}`}>{position.unrealizedPnl?.display ?? '—'}</td>
                <td className="py-2">{position.weightDisplay ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {portfolio.openOrders.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-foreground">Open orders</h3>
          {portfolio.openOrders.map(order => (
            <div key={order.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/10 px-3 py-2 text-sm">
              <span>{order.side.toUpperCase()} {order.quantity.display} {order.symbol} @ {order.limitPrice.display}</span>
              <span className="text-xs text-muted-foreground">{order.reserveDisplay}</span>
              <button type="button" className="btn-ghost text-xs" onClick={() => void onCancel(order.id)}>Cancel</button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function QuoteStrip({ quote, error, onRefresh }: { quote: QuoteView | null; error: string | null; onRefresh: () => void }) {
  return (
    <div className="rounded-xl border border-border/10 bg-foreground/5 px-3 py-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs uppercase tracking-wider text-muted-foreground">Live quote</span>
        <button type="button" className="text-xs text-emerald-300" onClick={onRefresh}>Refresh</button>
      </div>
      {error && <p className="mt-1 text-rose-300">{error}</p>}
      {quote && (
        <p className="mt-1 break-words text-foreground/90">
          Bid {quote.bid.display} · Ask {quote.ask.display} · Last {quote.last.display}
          <span className="mt-1 block text-xs text-muted-foreground">{quote.source}{quote.stale ? ' · stale' : ''} · {formatWhen(quote.fetchedAt)}</span>
        </p>
      )}
      {!quote && !error && <p className="mt-1 text-muted-foreground">Fetching…</p>}
    </div>
  )
}

function PreviewCard({ preview }: { preview: PreviewView }) {
  const rows: Array<[string, string]> = [
    ['Status', preview.kind === 'rest' ? 'Rests on the book' : `Fills now · ${preview.liquidity}`],
    ['Quantity', preview.quantity.display],
    ['Price', preview.fillPrice.display],
    ['Gross', preview.gross.display],
    ['Fee', `${preview.fee.display} (${preview.feePercent})`],
    ['Est. slippage', `${preview.slippage.display} (${preview.slippageBps} bps)`],
    [preview.netLabel, preview.net.display],
  ]
  return (
    <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3">
      <p className="text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-emerald-200">Pre-trade estimate</p>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
        {preview.notes.map(note => <li key={note}>{note}</li>)}
      </ul>
    </div>
  )
}

function Ledger({ fills }: { fills: TradingStateView['ledger']['paper'] }) {
  return (
    <div className="glass-card min-w-0 max-w-full p-5">
      <h2 className="text-base font-semibold text-foreground">Order & fill ledger</h2>
      <p className="mt-1 text-xs text-muted-foreground sm:hidden">Scroll sideways for fees, slippage, and net.</p>
      <div className="mt-3 max-w-full min-w-0 overflow-x-auto">
        <table className="w-full min-w-[860px] text-left text-xs">
          <thead className="uppercase tracking-wider text-muted-foreground">
            <tr>
              {['Time', 'Symbol', 'Side', 'Type', 'Qty', 'Price', 'Gross', 'Fee', 'Slippage', 'Net', 'Realized'].map(label => (
                <th key={label} className="py-2 pr-3 font-medium">{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {fills.length === 0 && <tr><td colSpan={11} className="py-4 text-sm text-muted-foreground">No fills yet.</td></tr>}
            {fills.map(fill => (
              <tr key={fill.id} className="border-t border-border/10">
                <td className="py-2 pr-3 whitespace-nowrap">{formatWhen(fill.createdAt)}</td>
                <td className="py-2 pr-3">{fill.symbol}</td>
                <td className={`py-2 pr-3 ${fill.side === 'buy' ? 'text-emerald-300' : 'text-rose-300'}`}>{fill.side}</td>
                <td className="py-2 pr-3">{fill.orderType} · {fill.liquidity}</td>
                <td className="py-2 pr-3">{fill.quantity.display}</td>
                <td className="py-2 pr-3">{fill.price.display}</td>
                <td className="py-2 pr-3">{fill.gross.display}</td>
                <td className="py-2 pr-3">{fill.fee.display}</td>
                <td className="py-2 pr-3">{fill.slippage.display}</td>
                <td className="py-2 pr-3">{fill.netLabel} {fill.net.display}</td>
                <td className={`py-2 pr-3 ${tone(fill.realizedPnl.sign)}`}>{fill.realizedPnl.display}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function SettingsPanel({ form, baseline, onChange, onSave, onReset }: {
  form: SettingsView
  baseline: string
  onChange: (form: SettingsView) => void
  onSave: () => Promise<void>
  onReset: () => void
}) {
  const set = (patch: Partial<SettingsView>) => onChange({ ...form, ...patch })
  return (
    <section className="glass-card min-w-0 max-w-full space-y-4 p-5">
      <div>
        <h2 className="text-base font-semibold text-foreground">Trading settings</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Defaults match Coinbase Advanced Trade&apos;s US introductory spot schedule effective September 16, 2026: 0.50% maker and 0.90% taker.
          Slippage is not a Coinbase fee. 5 bps estimates a small market-order walk of the book on liquid USD pairs.
        </p>
      </div>
      <div className="grid gap-3 md:grid-cols-4">
        <Field label="Starting paper balance" value={form.startingBalance} onChange={value => set({ startingBalance: value })} />
        <Field label="Maker fee %" value={form.makerFeePercent} onChange={value => set({ makerFeePercent: value })} />
        <Field label="Taker fee %" value={form.takerFeePercent} onChange={value => set({ takerFeePercent: value })} />
        <Field label="Slippage (bps)" value={form.slippageBps} onChange={value => set({ slippageBps: value })} />
      </div>
      <p className="text-xs text-muted-foreground">Current paper baseline {baseline}. A new starting balance applies immediately only before the first paper fill; otherwise it applies on reset. {form.feeScheduleLabel}</p>
      <div className="border-t border-border/10 pt-4 space-y-3">
        <label className="flex items-center justify-between gap-3">
          <span>
            <span className="block text-sm font-medium text-foreground">Local advisor</span>
            <span className="block text-xs text-muted-foreground">Optional OpenAI-compatible endpoint, such as Ollama or llama.cpp. It can comment only. It cannot place orders.</span>
          </span>
          <button type="button" role="switch" aria-checked={form.aiEnabled} onClick={() => set({ aiEnabled: !form.aiEnabled, aiModel: form.aiModel || AI_MODEL_EXAMPLE })} className={`relative h-6 w-11 rounded-full ${form.aiEnabled ? 'bg-emerald-500' : 'bg-muted'}`}>
            <span className={`absolute top-1 h-4 w-4 rounded-full bg-white ${form.aiEnabled ? 'left-6' : 'left-1'}`} />
          </button>
        </label>
        {form.aiEnabled && (
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Base URL" value={form.aiBaseUrl} onChange={value => set({ aiBaseUrl: value })} placeholder={AI_URL_EXAMPLE} />
            <Field label="Model" value={form.aiModel} onChange={value => set({ aiModel: value })} placeholder={AI_MODEL_EXAMPLE} />
            <Field label="API key (optional)" value={form.aiApiKey} onChange={value => set({ aiApiKey: value })} placeholder="Usually blank for Ollama" type="password" />
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary text-sm" onClick={() => void onSave()}>Save settings</button>
        <button type="button" className="btn-danger text-sm" onClick={onReset}>Reset paper account</button>
      </div>
    </section>
  )
}

function Field({ label, value, onChange, placeholder, type = 'text' }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; type?: string }) {
  return (
    <label className="block text-xs text-muted-foreground">
      {label}
      <input className="input-dark mt-1" type={type} value={value} placeholder={placeholder} onChange={event => onChange(event.target.value)} />
    </label>
  )
}
