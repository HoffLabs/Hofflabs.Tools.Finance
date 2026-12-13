"use client"

import { useMemo, useState, useEffect } from 'react'
import Link from 'next/link'
import AccountBalances from './components/AccountBalances'
import DashboardCharts from './components/DashboardCharts'
import InitialSyncLoader from './components/InitialSyncLoader'
import { useSync } from './hooks/useSync'
import { useDashboardData } from './hooks/useDashboardData'
import { useTransactionAlerts } from './hooks/useTransactionAlerts'
import { formatCurrency, formatDate } from './utils/formatters'
import { autoCategorize } from '@/lib/utils/autoCategorizer'
import { classifyTransaction } from '@/lib/utils/transactionClassification'
import { mergeCardPayments } from './utils/mergeCardPayments'
import { DashboardSkeleton } from '@/app/components/Skeleton'
import SyncProgressOverlay from './components/SyncProgressOverlay'
import DebtPayoffCalculator from './components/DebtPayoffCalculator'
import EnhancedStatsGrid from './components/EnhancedStatsGrid'
import SpendingStreaks from './components/SpendingStreaks'
import AlertBanners from './components/AlertBanners'
import PastAlertsCard from './components/PastAlertsCard'
import { estimateTaxes } from './utils/taxEstimator'
import { applyAccountTypeOverride } from './utils/accountTypes'
import type { PaycheckDeductions } from '@/lib/db/types'

const SECTION_KEYS = [
  { key: 'statsGrid', label: 'Stats' },
  { key: 'anomalies', label: 'Alerts' },
  { key: 'charts', label: 'Charts' },
  { key: 'topMerchants', label: 'Top Merchants' },
  { key: 'topCategories', label: 'Top Categories' },
  { key: 'streaks', label: 'Streaks' },
  { key: 'debtCalculator', label: 'Debt Calculator' },
  { key: 'accounts', label: 'Accounts' },
  { key: 'recentTransactions', label: 'Recent Txns' },
] as const

type SectionKey = (typeof SECTION_KEYS)[number]['key']

export default function DashboardClient({ userId }: { userId: string }) {
  const [timeRange, setTimeRange] = useState<string>('monthly')
  const [showLoader, setShowLoader] = useState(true)
  const [checkingSync, setCheckingSync] = useState(true)
  const [monthlyIncome, setMonthlyIncome] = useState<number>(0)
  const [userAge, setUserAge] = useState<number>(0)
  const [payDay, setPayDay] = useState<number>(0)
  const [zipCode, setZipCode] = useState<string>('')
  const [deductions, setDeductions] = useState<PaycheckDeductions>({})
  const [accountOrder, setAccountOrder] = useState<string[]>([])
  const [accountTypes, setAccountTypes] = useState<Record<string, string>>({})

  useEffect(() => {
    const checkSyncStatus = async () => {
      try {
        const response = await fetch('/api/plaid/sync-status')
        const data = await response.json()
        if (data.success && data.data.allSynced) setShowLoader(false)
      } catch {
        setShowLoader(false)
      } finally {
        setCheckingSync(false)
      }
    }
    checkSyncStatus()
  }, [])

  const [showCustomize, setShowCustomize] = useState(false)
  const [sections, setSections] = useState<Record<SectionKey, boolean>>({
    statsGrid: true,
    anomalies: true,
    charts: true,
    topMerchants: true,
    topCategories: true,
    streaks: true,
    debtCalculator: false,
    accounts: true,
    recentTransactions: true,
  })

  const { syncing, initialSyncDone, triggerSync } = useSync(() => refetch(true))
  const { accounts, transactions, analytics, loading, error, refetch } = useDashboardData({
    selectedAccounts: [], dateRange: 'all', timeRange,
    customStartDate: '', customEndDate: '', initialSyncDone,
  })

  const { activeAlerts, pastAlerts, dismissAlert, restoreAlert, restoreAllAlerts } = useTransactionAlerts(transactions)

  const orderedAccounts = useMemo(() => {
    const rank = new Map(accountOrder.map((id, index) => [id, index]))
    return accounts
      .map((account, index) => ({
        account: applyAccountTypeOverride(account, accountTypes[account.id]),
        index,
      }))
      .sort((a, b) => {
        const aRank = rank.get(a.account.id) ?? 1000 + a.index
        const bRank = rank.get(b.account.id) ?? 1000 + b.index
        return aRank - bRank
      })
      .map(entry => entry.account)
  }, [accounts, accountOrder, accountTypes])

  const recentTransactions = useMemo(
    () => mergeCardPayments(transactions, name => autoCategorize(name)).slice(0, 10),
    [transactions],
  )
  // Load dashboard section preferences and income
  useEffect(() => {
    fetch('/api/user/settings').then(r => r.ok ? r.json() : null).then(d => {
      const prefs = d?.data?.preferences
      if (prefs?.dashboardSections) {
        setSections(prev => ({ ...prev, ...prefs.dashboardSections }))
      }
      if (prefs?.monthlyIncome) setMonthlyIncome(prefs.monthlyIncome)
      if (prefs?.age) setUserAge(prefs.age)
      if (prefs?.payDay) setPayDay(prefs.payDay)
      if (d?.data?.zipCode) setZipCode(d.data.zipCode)
      if (prefs?.deductions) setDeductions(prefs.deductions)
      if (Array.isArray(prefs?.accountOrder)) setAccountOrder(prefs.accountOrder)
      if (prefs?.accountTypes) setAccountTypes(prefs.accountTypes)
    }).catch(() => {})
  }, [])

  // Compute take-home pay from tax estimator + deductions
  const annualGross = monthlyIncome * 12
  const taxEstimate = annualGross > 0 && zipCode ? estimateTaxes(annualGross, zipCode) : null
  const totalDeductions = (deductions.retirement || 0) + (deductions.healthInsurance || 0) + (deductions.hsa || 0) + (deductions.dentalVision || 0) + (deductions.otherPreTax || 0)
  const takeHomePay = taxEstimate ? taxEstimate.monthlyTakeHome - totalDeductions : 0

  const toggleSection = (key: SectionKey) => {
    const newVal = !sections[key]
    setSections(prev => ({ ...prev, [key]: newVal }))
    fetch('/api/user/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preferences: { dashboardSections: { [key]: newVal } } }),
    })
  }

  const totalBalance = orderedAccounts.reduce((sum, account) => {
    const balance = account.balance ? Number(account.balance) : 0
    return account.type === 'credit' ? sum - balance : sum + balance
  }, 0)

  const creditTotal = orderedAccounts.filter(a => a.type === 'credit').reduce((s, a) => s + (a.balance || 0), 0)

  const handleRemoveAccount = async (accountId: string) => {
    try {
      const response = await fetch(`/api/accounts/disconnect?account_id=${accountId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' } })
      if (response.ok) refetch()
    } catch (err) {
      console.error('Error removing account:', err)
    }
  }

  const getTimeLabel = () => {
    const labels: Record<string, string> = { weekly: 'This week', monthly: 'This month', yearly: 'This year', lastyear: 'Last year' }
    return labels[timeRange] || 'Custom range'
  }

  if (checkingSync) return <DashboardSkeleton />
  if (showLoader) return <InitialSyncLoader onSyncComplete={() => { setShowLoader(false); refetch(true) }} />
  if (loading) return <DashboardSkeleton />

  if (error) {
    return (
      <div className="p-6 lg:p-8">
        <div className="glass-card p-6">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-full bg-rose-500/10 flex items-center justify-center">
              <svg className="w-5 h-5 text-rose-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>
            </div>
            <div>
              <p className="text-sm font-medium text-foreground">Oops, we couldn't fetch your financial chaos</p>
              <p className="text-xs text-muted-foreground/80">{error}</p>
            </div>
          </div>
          <button onClick={() => refetch()} className="btn-primary text-sm">Retry</button>
        </div>
      </div>
    )
  }

  const topMerchants = analytics?.top_merchants || []
  const topCategories = analytics?.category_breakdown || []
  const hasSidePanels = (sections.anomalies && pastAlerts.length > 0) || sections.debtCalculator

  return (
    <div className="p-4 sm:p-5 lg:p-6 space-y-3 sm:space-y-4">
      {syncing && <SyncProgressOverlay />}

      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between animate-fade-in-up stagger-1">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-foreground">Dashboard</h1>
          <p className="text-xs text-muted-foreground/80">
            {orderedAccounts.length} account{orderedAccounts.length !== 1 ? 's' : ''} connected · {getTimeLabel()}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowCustomize(!showCustomize)}
            className={`btn-ghost text-xs flex items-center gap-1.5 border px-2.5 py-1.5 ${
              showCustomize ? 'border-emerald-500 text-emerald-400' : 'border-border/10'
            }`}
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" />
            </svg>
            <span className="hidden sm:inline">Customize</span>
          </button>
          <button
            onClick={() => triggerSync(false)}
            disabled={syncing}
            className="btn-primary text-xs flex items-center gap-1.5 px-2.5 py-1.5"
          >
            <svg className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            {syncing ? 'Syncing...' : 'Sync'}
          </button>
        </div>
      </div>

      {/* Customize panel */}
      {showCustomize && (
        <div className="glass-card p-3 animate-fade-in-up">
          <p className="text-[0.625rem] font-medium text-muted-foreground uppercase tracking-wider mb-2">Toggle sections:</p>
          <div className="flex flex-wrap gap-1.5">
            {SECTION_KEYS.map(item => (
              <button
                key={item.key}
                onClick={() => toggleSection(item.key)}
                className={`px-2.5 py-1 rounded-lg text-[0.6875rem] font-medium transition-all border ${
                  sections[item.key]
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                    : 'bg-muted/50 border-border/10 text-muted-foreground/80'
                }`}
              >
                {sections[item.key] ? '✓' : '○'} {item.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {sections.anomalies && activeAlerts.length > 0 && (
        <AlertBanners alerts={activeAlerts} onDismiss={dismissAlert} />
      )}

      {/* Account balances */}
      {sections.accounts && (
        <AccountBalances
          accounts={orderedAccounts}
          totalBalance={totalBalance}
          formatCurrency={formatCurrency}
          onRemoveAccount={handleRemoveAccount}
        />
      )}

      {/* Condensed stats */}
      {sections.statsGrid && (
        <EnhancedStatsGrid
          creditTotal={creditTotal}
          totalSpent={analytics?.total_spent || 0}
          monthlyIncome={monthlyIncome}
          takeHomePay={takeHomePay > 0 ? takeHomePay : undefined}
          transactionCount={analytics?.transaction_count ?? transactions.length}
          payDay={payDay}
          userAge={userAge}
        />
      )}

      {sections.charts && analytics && (
        <section className="animate-fade-in-up">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Overview · {getTimeLabel()}</h2>
            <select
              value={timeRange}
              onChange={(e) => setTimeRange(e.target.value)}
              className="px-2 py-1 text-xs"
            >
              <option value="weekly">This Week</option>
              <option value="monthly">This Month</option>
              <option value="yearly">This Year</option>
              <option value="lastyear">Last Year</option>
            </select>
          </div>
          <DashboardCharts analytics={analytics} formatCurrency={formatCurrency} />
        </section>
      )}

      <div className="grid grid-cols-1 gap-3 sm:gap-4 xl:grid-cols-12">
        <div className={`space-y-3 sm:space-y-4 ${hasSidePanels ? 'xl:col-span-8' : 'xl:col-span-12'}`}>
          {sections.recentTransactions && (
            <div className="glass-card p-3 sm:p-4 animate-fade-in-up">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-semibold text-foreground/90 uppercase tracking-wider">Recent Transactions</h3>
                <Link href="/dashboard/transactions" className="text-[0.6875rem] text-blue-400 hover:text-blue-300 transition-colors">
                  View all
                </Link>
              </div>
              {recentTransactions.length > 0 ? (
                <div className="space-y-0.5">
                  {recentTransactions.map(item => {
                    const tx = item.tx
                    const kind = classifyTransaction(Number(tx.amount), item.category, tx.account?.type)
                    const isTransfer = !item.isCardPayment && kind === 'transfer'
                    const isRefund = kind === 'refund'
                    const isExpense = kind === 'expense'
                    return (
                      <div key={item.key} className="flex items-center justify-between py-1.5 px-2 rounded-lg hover:bg-muted/50 transition-colors">
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium text-foreground truncate">{item.displayName}</p>
                          <p className="text-[0.625rem] text-muted-foreground/80">{formatDate(tx.date)} · {item.accountLabel}</p>
                        </div>
                        <span className={`text-xs font-semibold ml-3 tabular-nums ${item.isCardPayment ? 'text-orange-400' : isTransfer ? 'text-muted-foreground' : isRefund ? 'text-emerald-400' : isExpense ? 'text-foreground/90' : 'text-emerald-400'}`}>
                          {item.isCardPayment || isTransfer ? '⇄ ' : isRefund ? '↩ ' : isExpense ? '-' : '+'}{formatCurrency(Math.abs(tx.amount))}
                        </span>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground/80 py-3 text-center">No transactions yet.</p>
              )}
            </div>
          )}

          {(sections.topMerchants || sections.topCategories) && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {sections.topMerchants && topMerchants.length > 0 && (
                <div className="glass-card p-3 sm:p-4 animate-fade-in-up">
                  <h3 className="text-xs font-semibold text-foreground/90 uppercase tracking-wider mb-2">Top Merchants</h3>
                  <div className="space-y-1.5">
                    {topMerchants.slice(0, 8).map((merchant: any, i: number) => {
                      const maxAmount = topMerchants[0]?.amount || 1
                      const pct = (merchant.amount / maxAmount) * 100
                      return (
                        <div key={i}>
                          <div className="flex items-center justify-between mb-0.5">
                            <div className="flex items-center gap-1.5 min-w-0 flex-1">
                              <span className="text-[0.625rem] font-bold text-muted-foreground/60">#{i + 1}</span>
                              <span className="text-xs text-foreground truncate">{merchant.name}</span>
                              <span className="text-[0.625rem] text-muted-foreground/80">{merchant.count}x</span>
                            </div>
                            <span className="text-xs font-semibold text-foreground ml-2">{formatCurrency(merchant.amount)}</span>
                          </div>
                          <div className="h-1 bg-muted rounded-full overflow-hidden">
                            <div className="h-full bg-gradient-to-r from-emerald-500 to-emerald-400 rounded-full" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {sections.topCategories && topCategories.length > 0 && (
                <div className="glass-card p-3 sm:p-4 animate-fade-in-up">
                  <h3 className="text-xs font-semibold text-foreground/90 uppercase tracking-wider mb-2">Spending by Category</h3>
                  <div className="space-y-1.5">
                    {topCategories.slice(0, 8).map((cat: any, i: number) => {
                      const maxAmount = topCategories[0]?.spent || 1
                      const pct = (cat.spent / maxAmount) * 100
                      const colors = ['from-blue-500 to-blue-400', 'from-emerald-500 to-emerald-400', 'from-amber-500 to-amber-400', 'from-rose-500 to-rose-400', 'from-purple-500 to-purple-400', 'from-cyan-500 to-cyan-400', 'from-lime-500 to-lime-400', 'from-pink-500 to-pink-400']
                      return (
                        <div key={i}>
                          <div className="flex items-center justify-between mb-0.5">
                            <div className="flex items-center gap-1.5 min-w-0 flex-1">
                              <span className="text-[0.625rem] font-bold text-muted-foreground/60">#{i + 1}</span>
                              <span className="text-xs text-foreground truncate">{cat.name}</span>
                              {cat.count && <span className="text-[0.625rem] text-muted-foreground/80">{cat.count}x</span>}
                            </div>
                            <span className="text-xs font-semibold text-foreground ml-2">{formatCurrency(cat.spent)}</span>
                          </div>
                          <div className="h-1 bg-muted rounded-full overflow-hidden">
                            <div className={`h-full bg-gradient-to-r ${colors[i % colors.length]} rounded-full`} style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {hasSidePanels && (
          <div className="space-y-3 sm:space-y-4 xl:col-span-4">
            {sections.anomalies && pastAlerts.length > 0 && (
              <PastAlertsCard alerts={pastAlerts} onRestore={restoreAlert} onRestoreAll={restoreAllAlerts} />
            )}

            {sections.debtCalculator && (
              <DebtPayoffCalculator
                totalDebt={creditTotal}
                monthlySpending={analytics?.total_spent || 0}
                monthlyIncome={monthlyIncome}
                userAge={userAge}
              />
            )}
          </div>
        )}
      </div>

      {/* Spending activity heatmap */}
      {sections.streaks && (
        <SpendingStreaks transactions={transactions} />
      )}
    </div>
  )
}
