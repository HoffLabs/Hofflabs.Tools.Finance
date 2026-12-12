'use client'

import type { StoredAlert } from '../hooks/useTransactionAlerts'
import { formatCurrency } from '../utils/formatters'

interface PastAlertsCardProps {
  alerts: StoredAlert[]
  onRestore: (key: string) => void
  onRestoreAll: () => void
}

export default function PastAlertsCard({ alerts, onRestore, onRestoreAll }: PastAlertsCardProps) {
  if (alerts.length === 0) return null

  return (
    <div className="glass-card p-3 sm:p-4 animate-fade-in-up">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground/80">Past alerts</h3>
          <span className="rounded-full bg-foreground/5 px-2 py-0.5 text-[0.5625rem] font-medium text-muted-foreground/70">
            {alerts.length}
          </span>
        </div>
        <button
          onClick={onRestoreAll}
          className="text-[0.625rem] font-medium text-muted-foreground/70 transition hover:text-foreground"
        >
          Restore all
        </button>
      </div>

      <div className="space-y-1.5">
        {alerts.map(alert => (
          <div
            key={alert.key}
            className="flex items-start gap-2 rounded-lg border border-border/10 bg-foreground/[0.02] px-2.5 py-2 opacity-60 transition hover:opacity-80"
          >
            <svg className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground/60" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>

            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-muted-foreground">{alert.title}</p>
              <p className="mt-0.5 line-clamp-2 text-[0.625rem] text-muted-foreground/50" title={alert.description}>
                {alert.description}
              </p>
              <p className="mt-0.5 text-[0.5625rem] text-muted-foreground/40">
                Dismissed {new Date(alert.dismissedAt).toLocaleDateString()}
              </p>
            </div>

            {alert.amount !== undefined && (
              <span className="shrink-0 text-[0.625rem] font-medium tabular-nums text-muted-foreground/60">
                {formatCurrency(alert.amount)}
              </span>
            )}

            <button
              onClick={() => onRestore(alert.key)}
              className="shrink-0 rounded p-0.5 text-muted-foreground/50 transition hover:text-foreground"
              aria-label={`Restore ${alert.title}`}
              title="Restore alert"
            >
              <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
