'use client'

import { transactionAlertKey, type TransactionAlert } from '../hooks/useTransactionAlerts'
import { formatCurrency } from '../utils/formatters'

interface AlertBannersProps {
  alerts: TransactionAlert[]
  onDismiss: (alert: TransactionAlert) => void
}

export default function AlertBanners({ alerts, onDismiss }: AlertBannersProps) {
  if (alerts.length === 0) return null

  return (
    <div className="space-y-2">
      {alerts.map(alert => {
        const critical = alert.severity === 'critical'

        return (
          <div
            key={transactionAlertKey(alert)}
            className={`flex flex-col gap-2 rounded-xl border px-3 py-2 backdrop-blur-md sm:flex-row sm:items-center ${
              critical
                ? 'border-rose-500/30 bg-rose-500/10'
                : 'border-amber-500/30 bg-amber-500/10'
            }`}
          >
            <svg
              className={`h-4 w-4 shrink-0 ${critical ? 'text-rose-400' : 'text-amber-400'}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className={`text-xs font-semibold ${critical ? 'text-rose-300' : 'text-amber-300'}`}>
                  {alert.title}
                </p>
                <span className={`rounded-full px-1.5 py-0.5 text-[0.5625rem] font-medium uppercase tracking-wider ${
                  critical ? 'bg-rose-500/15 text-rose-300' : 'bg-amber-500/15 text-amber-300'
                }`}>
                  {critical ? 'Critical' : 'Warning'}
                </span>
              </div>
              <p className="mt-0.5 line-clamp-2 text-[0.625rem] text-muted-foreground/80" title={alert.description}>
                {alert.description}
              </p>
            </div>

            {alert.amount !== undefined && (
              <span className="shrink-0 text-xs font-semibold tabular-nums text-foreground/90">
                {formatCurrency(alert.amount)}
              </span>
            )}

            <button
              onClick={() => onDismiss(alert)}
              className="shrink-0 self-start rounded p-1 text-muted-foreground/60 transition hover:bg-foreground/5 hover:text-foreground sm:self-auto"
              aria-label={`Dismiss ${alert.title}`}
              title="Dismiss alert"
            >
              <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        )
      })}
    </div>
  )
}
