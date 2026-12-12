'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'

interface Account {
  id: string
  name: string
  type: string
  subtype?: string
  mask: string
  balance: number
  available_balance?: number | null
  currency: string
}

interface AccountBalancesProps {
  accounts: Account[]
  totalBalance: number
  formatCurrency: (amount: number) => string
  onRemoveAccount: (accountId: string) => Promise<void>
}

const TYPE_STYLES: Record<string, { badge: string; text: string; label: string }> = {
  depository: { badge: 'bg-blue-500/15', text: 'text-blue-300', label: 'Bank' },
  credit: { badge: 'bg-purple-500/15', text: 'text-purple-300', label: 'Credit card' },
  loan: { badge: 'bg-amber-500/15', text: 'text-amber-300', label: 'Loan' },
  investment: { badge: 'bg-indigo-500/15', text: 'text-indigo-300', label: 'Investment' },
}

function styleFor(account: Account) {
  const base = TYPE_STYLES[account.type] || { badge: 'bg-foreground/5', text: 'text-muted-foreground', label: account.type }
  if (account.type === 'depository' && account.subtype === 'savings') {
    return { ...base, badge: 'bg-emerald-500/15', text: 'text-emerald-300', label: 'Savings' }
  }
  if (account.type === 'depository' && account.subtype === 'checking') {
    return { ...base, label: 'Checking' }
  }
  return base
}

const GROUPS = [
  { key: 'checking', label: 'Checking', match: (a: Account) => a.type === 'depository' && a.subtype === 'checking' },
  { key: 'savings', label: 'Savings', match: (a: Account) => a.type === 'depository' && a.subtype === 'savings' },
  { key: 'bank', label: 'Bank accounts', match: (a: Account) => a.type === 'depository' && a.subtype !== 'checking' && a.subtype !== 'savings' },
  { key: 'credit', label: 'Credit cards', match: (a: Account) => a.type === 'credit' },
  { key: 'investment', label: 'Investments', match: (a: Account) => a.type === 'investment' },
  { key: 'loan', label: 'Loans', match: (a: Account) => a.type === 'loan' },
  { key: 'other', label: 'Other', match: (a: Account) => !['depository', 'credit', 'investment', 'loan'].includes(a.type) },
]

export default function AccountBalances({
  accounts,
  totalBalance,
  formatCurrency,
  onRemoveAccount,
}: AccountBalancesProps) {
  const [openGroup, setOpenGroup] = useState<string | null>(null)

  const cash = accounts
    .filter(a => a.type === 'depository')
    .reduce((sum, a) => sum + Number(a.balance || 0), 0)
  const credit = accounts
    .filter(a => a.type === 'credit')
    .reduce((sum, a) => sum + Math.abs(Number(a.balance || 0)), 0)

  const groups = useMemo(
    () => GROUPS
      .map(group => ({ ...group, accounts: accounts.filter(group.match) }))
      .filter(group => group.accounts.length > 0),
    [accounts],
  )

  useEffect(() => {
    setOpenGroup(current => (current && groups.some(group => group.key === current)) ? current : groups[0]?.key ?? null)
  }, [groups])

  return (
    <section className="glass-card p-3 sm:p-4 animate-fade-in-up">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground/90">Accounts</h2>
          <span className="rounded-full bg-foreground/5 px-2 py-0.5 text-[0.625rem] font-medium text-muted-foreground/80">
            Net {formatCurrency(totalBalance)}
          </span>
        </div>
        <div className="flex items-center gap-1.5 text-[0.625rem] font-medium">
          <span className="rounded-full bg-blue-500/10 px-2 py-0.5 text-blue-300">Cash {formatCurrency(cash)}</span>
          <span className="rounded-full bg-purple-500/10 px-2 py-0.5 text-purple-300">Credit {formatCurrency(credit)}</span>
          <Link href="/dashboard/settings" className="rounded-full px-2 py-0.5 text-muted-foreground/80 transition hover:text-foreground">
            Manage
          </Link>
        </div>
      </div>

      {accounts.length === 0 ? (
        <div className="rounded-xl border border-border/10 bg-foreground/[0.03] px-4 py-5 text-center">
          <p className="text-sm text-muted-foreground/80">No accounts connected yet.</p>
          <Link href="/dashboard/settings" className="btn-primary mt-3 inline-block text-xs">Link a bank account</Link>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5">
            {groups.map(group => {
              const isDebt = group.key === 'credit' || group.key === 'loan'
              const groupTotal = group.accounts.reduce(
                (sum, account) => sum + Math.abs(Number(account.balance || 0)),
                0,
              )
              const open = openGroup === group.key

              return (
                <button
                  key={group.key}
                  onClick={() => setOpenGroup(open ? null : group.key)}
                  aria-expanded={open}
                  aria-controls={`account-group-${group.key}`}
                  className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[0.625rem] transition-all duration-200 ${
                    open
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : 'border-border/10 bg-foreground/[0.03] text-muted-foreground/80 hover:border-border/20 hover:text-foreground'
                  }`}
                >
                  <span className="font-semibold uppercase tracking-wider">{group.label}</span>
                  <span className="opacity-60">{group.accounts.length}</span>
                  <span className="font-semibold tabular-nums">{formatCurrency(groupTotal)}{isDebt ? ' owed' : ''}</span>
                  <svg
                    className={`h-3 w-3 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
              )
            })}
          </div>

          <div className="mt-1">
            {groups.map(group => {
              const isDebt = group.key === 'credit' || group.key === 'loan'
              const open = openGroup === group.key

              return (
                <div
                  key={group.key}
                  id={`account-group-${group.key}`}
                  className="expandable"
                  data-open={open}
                  aria-hidden={!open}
                >
                  <div className="expandable-inner">
                    <div className="grid gap-2 pt-1 grid-cols-[repeat(auto-fit,minmax(240px,1fr))]">
                      {group.accounts.map(account => {
                        const style = styleFor(account)
                        const owed = Math.abs(Number(account.balance || 0))
                        const available = Number(account.available_balance ?? 0)
                        const limit = isDebt && available > 0 ? owed + available : null
                        const utilization = limit && limit > 0 ? Math.min(100, Math.round((owed / limit) * 100)) : null

                        return (
                          <article
                            key={account.id}
                            className="relative rounded-xl border border-border/10 bg-foreground/[0.03] p-2.5 transition hover:border-border/20 hover:bg-foreground/[0.05]"
                          >
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                              <div className="flex min-w-0 flex-1 items-center gap-2">
                                <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${style.badge}`}>
                                  <span className={`text-[0.625rem] font-bold ${style.text}`}>
                                    {account.name.substring(0, 2).toUpperCase()}
                                  </span>
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-xs font-semibold text-foreground">{account.name}</p>
                                  <p className="text-[0.625rem] text-muted-foreground/70">{style.label} •••{account.mask}</p>
                                </div>
                              </div>

                              <div className="flex items-center justify-between gap-3 sm:justify-end">
                                <div className="text-left sm:text-right">
                                  <p className="text-[0.5625rem] uppercase tracking-wider text-muted-foreground/60">
                                    {isDebt ? 'Owed' : 'Balance'}
                                  </p>
                                  <p className={`text-lg font-bold tabular-nums ${isDebt ? 'text-rose-300' : 'text-foreground'}`}>
                                    {formatCurrency(owed)}
                                  </p>
                                </div>
                                {available > 0 && (
                                  <p className="text-right text-[0.625rem] leading-tight text-muted-foreground/70">
                                    {formatCurrency(available)}
                                    <span className="block text-[0.5625rem] text-muted-foreground/50">
                                      {isDebt ? 'available credit' : 'available'}
                                    </span>
                                  </p>
                                )}
                                <button
                                  onClick={async () => {
                                    if (confirm('Remove this account?')) await onRemoveAccount(account.id)
                                  }}
                                  className="rounded p-0.5 text-muted-foreground/50 transition hover:text-rose-400"
                                  title="Remove account"
                                  aria-label={`Remove ${account.name}`}
                                >
                                  <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                  </svg>
                                </button>
                              </div>
                            </div>

                            {utilization !== null && (
                              <div className="mt-1.5">
                                <div className="h-1 overflow-hidden rounded-full bg-foreground/10">
                                  <div
                                    className={`h-full rounded-full ${utilization >= 75 ? 'bg-rose-400' : utilization >= 40 ? 'bg-amber-400' : 'bg-emerald-400'}`}
                                    style={{ width: `${utilization}%` }}
                                  />
                                </div>
                                <p className="mt-0.5 text-[0.5625rem] text-muted-foreground/60">{utilization}% of limit used</p>
                              </div>
                            )}
                          </article>
                        )
                      })}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}
    </section>
  )
}
