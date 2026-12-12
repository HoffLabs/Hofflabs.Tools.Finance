import { useState, useEffect } from 'react'

export interface DashboardAccount {
  id: string
  name: string
  type: string
  subtype?: string
  mask: string
  balance: number
  available_balance?: number | null
  currency: string
}

interface UseDashboardDataProps {
  selectedAccounts: string[]
  dateRange: string
  timeRange: string
  customStartDate: string
  customEndDate: string
  initialSyncDone: boolean
}

export function useDashboardData({
  selectedAccounts,
  dateRange,
  timeRange,
  customStartDate,
  customEndDate,
  initialSyncDone,
}: UseDashboardDataProps) {
  const [accounts, setAccounts] = useState<DashboardAccount[]>([])
  const [transactions, setTransactions] = useState<any[]>([])
  const [analytics, setAnalytics] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchData = async (silent = false) => {
    try {
      if (!silent) setLoading(true)
      setError(null)

      // Fetch accounts
      const accountsResponse = await fetch('/api/accounts')
      if (!accountsResponse.ok) throw new Error('Failed to fetch accounts')
      const accountsData = await accountsResponse.json()

      // The dashboard heatmap needs a year of transactions, while the recent
      // list just slices the newest rows. Analytics are computed server-side.
      const heatmapStart = new Date()
      heatmapStart.setDate(heatmapStart.getDate() - 371)
      let transactionsUrl = `/api/transactions?limit=2000&start_date=${heatmapStart.toISOString().slice(0, 10)}`
      if (selectedAccounts.length > 0) {
        selectedAccounts.forEach(accountId => {
          transactionsUrl += `&account_id=${accountId}`
        })
      }

      const transactionsResponse = await fetch(transactionsUrl)
      if (!transactionsResponse.ok) throw new Error('Failed to fetch transactions')
      const transactionsData = await transactionsResponse.json()

      // Fetch analytics based on time range
      let analyticsUrl = `/api/analytics?time_range=${timeRange}`
      if (timeRange === 'custom' && customStartDate && customEndDate) {
        analyticsUrl += `&start_date=${customStartDate}&end_date=${customEndDate}`
      }
      const analyticsResponse = await fetch(analyticsUrl)
      if (!analyticsResponse.ok) throw new Error('Failed to fetch analytics')
      const analyticsData = await analyticsResponse.json()

      setAccounts(accountsData.data.accounts)
      setTransactions(transactionsData.data.transactions)
      setAnalytics(analyticsData.data)

    } catch (err) {
      console.error('Error fetching data:', err)
      setError(err instanceof Error ? err.message : 'Failed to fetch data')
    } finally {
      setLoading(false)
    }
  }

  // Fetch data when filters change or after initial sync
  // Use JSON.stringify for array comparison to avoid reference issues
  const selectedAccountsKey = JSON.stringify(selectedAccounts)
  
  useEffect(() => {
    if (initialSyncDone) {
      // For custom range, only fetch if both dates are set
      if (timeRange === 'custom' && (!customStartDate || !customEndDate)) {
        return
      }
      fetchData()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAccountsKey, dateRange, timeRange, customStartDate, customEndDate, initialSyncDone])

  return {
    accounts,
    transactions,
    analytics,
    loading,
    error,
    refetch: (silent = false) => fetchData(silent),
  }
}
