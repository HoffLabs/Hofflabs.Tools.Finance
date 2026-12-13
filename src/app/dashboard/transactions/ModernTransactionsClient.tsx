"use client"

import { useState, useEffect, useMemo, useRef, useCallback, useDeferredValue } from 'react'
import { formatCurrency, formatDate, getTimeCost } from '../utils/formatters'
import { autoCategorize, CATEGORIES } from '@/lib/utils/autoCategorizer'
import { classifyTransaction, isNonSpendingCategory } from '@/lib/utils/transactionClassification'
import MultiSelectDropdown from '../components/MultiSelectDropdown'
import { estimateTaxes } from '../utils/taxEstimator'
import { mergeCardPayments, type DisplayTransaction } from '../utils/mergeCardPayments'

const CATEGORY_COLORS: Record<string, string> = {
  'Housing': 'from-blue-500 to-blue-400', 'Utilities': 'from-amber-500 to-amber-400',
  'Groceries': 'from-emerald-500 to-emerald-400', 'Dining': 'from-orange-500 to-orange-400',
  'Transportation': 'from-cyan-500 to-cyan-400', 'Shopping': 'from-pink-500 to-pink-400',
  'Entertainment': 'from-purple-500 to-purple-400', 'Healthcare': 'from-rose-500 to-rose-400',
  'Insurance': 'from-muted-foreground/50 to-muted-foreground/30', 'Subscriptions': 'from-violet-500 to-violet-400',
  'Education': 'from-indigo-500 to-indigo-400', 'Fitness': 'from-lime-500 to-lime-400',
  'Travel': 'from-sky-500 to-sky-400', 'Personal Care': 'from-fuchsia-500 to-fuchsia-400',
  'Pets': 'from-yellow-500 to-yellow-400', 'Transfer': 'from-gray-500 to-gray-400',
  'Credit Card Payments': 'from-teal-500 to-teal-400', 'Income': 'from-emerald-600 to-emerald-500',
  'Loan Payment': 'from-orange-600 to-orange-500',
  'Investments': 'from-blue-600 to-blue-500',
  'Software & Digital': 'from-indigo-600 to-indigo-500',
  'Bank Fees': 'from-red-600 to-red-500',
  'Taxes': 'from-amber-600 to-amber-500',
  'Professional Services': 'from-teal-600 to-teal-500',
  'Outdoor & Recreation': 'from-green-600 to-green-500',
  'Uncategorized': 'from-muted-foreground/60 to-muted-foreground/40',
}

const PAGE_SIZE = 50

function timeframeCutoff(timeframe: string): Date | null {
  if (timeframe === 'all') return null
  const now = new Date()
  if (timeframe === 'weekly') {
    const day = now.getDay()
    const diff = now.getDate() - day + (day === 0 ? -6 : 1)
    return new Date(now.getFullYear(), now.getMonth(), diff)
  }
  if (timeframe === 'monthly') return new Date(now.getFullYear(), now.getMonth(), 1)
  if (timeframe === 'yearly') return new Date(now.getFullYear(), 0, 1)
  if (timeframe.startsWith('last_')) {
    const days = parseInt(timeframe.replace('last_', ''))
    const date = new Date()
    date.setDate(date.getDate() - days)
    return date
  }
  return null
}

function localDateKey(date: Date): string {
  return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0")
}

export default function ModernTransactionsClient({ userId }: { userId: string }) {
  const [transactions, setTransactions] = useState<any[]>([])
  const [accounts, setAccounts] = useState<any[]>([])
  const [merchantOverrides, setMerchantOverrides] = useState<Map<string, string>>(new Map())
  const [monthlyIncome, setMonthlyIncome] = useState(0)
  const [takeHomePay, setTakeHomePay] = useState(0)
  const [hoursPerWeek, setHoursPerWeek] = useState(40)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [showAllCategories, setShowAllCategories] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [timeframe, setTimeframe] = useState('all')
  const [selectedType, setSelectedType] = useState<'all' | 'spending' | 'income' | 'transfers' | 'refunds'>('all')
  const [selectedCategories, setSelectedCategories] = useState<string[]>([])
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([])
  const [sortBy, setSortBy] = useState('date_desc')
  const [sortLoaded, setSortLoaded] = useState(false)
  const [minAmount, setMinAmount] = useState('')
  const [maxAmount, setMaxAmount] = useState('')
  const [showCategoryPanel, setShowCategoryPanel] = useState(true)
  const [showStats, setShowStats] = useState(true)
  const [showTimeCost, setShowTimeCost] = useState(true)
  const [showCustomize, setShowCustomize] = useState(false)
  const [selectedTxIds, setSelectedTxIds] = useState<Set<string>>(new Set())
  const [bulkCategory, setBulkCategory] = useState('')
  const [aiCategorizing, setAiCategorizing] = useState(false)
  const [aiProgress, setAiProgress] = useState<{ current: number; total: number; phase: string } | null>(null)
  const lastClickedIndexRef = useRef<number>(-1)
  
  // Pagination state
  const [hasMore, setHasMore] = useState(true)
  const [totalCount, setTotalCount] = useState(0)
  const loadMoreRef = useRef<HTMLDivElement>(null)
  
  // Server-side computed stats (all-time totals)
  const [serverStats, setServerStats] = useState<{
    total_spent: number
    total_income: number
    avg_transaction: number
    transaction_count: number
    category_breakdown: Array<{ name: string; spent: number; count: number }>
  } | null>(null)

  useEffect(() => {
    try {
      const stored = localStorage.getItem('txn_sort')
      if (stored) setSortBy(stored)
    } catch {
      // Ignore unavailable storage.
    }
    setSortLoaded(true)
  }, [])

  useEffect(() => {
    if (!sortLoaded) return
    try {
      localStorage.setItem('txn_sort', sortBy)
    } catch {
      // Ignore unavailable storage.
    }
  }, [sortBy, sortLoaded])

  // --- SessionStorage cache helpers ---
  const CACHE_KEY = 'txn_cache'
  const CACHE_TTL = 5 * 60 * 1000 // 5 minutes

  const writeCache = useCallback((key: string, data: any) => {
    try {
      sessionStorage.setItem(`${CACHE_KEY}_${key}`, JSON.stringify({ ts: Date.now(), data }))
    } catch { /* quota exceeded – ignore */ }
  }, [])

  const readCache = useCallback(<T,>(key: string): T | null => {
    try {
      const raw = sessionStorage.getItem(`${CACHE_KEY}_${key}`)
      if (!raw) return null
      const parsed = JSON.parse(raw)
      if (Date.now() - parsed.ts > CACHE_TTL) {
        sessionStorage.removeItem(`${CACHE_KEY}_${key}`)
        return null
      }
      return parsed.data as T
    } catch { return null }
  }, [])

  const deferredSearch = useDeferredValue(searchQuery)
  const deferredMin = useDeferredValue(minAmount)
  const deferredMax = useDeferredValue(maxAmount)

  const buildTransactionParams = useCallback((offset: number, limit: number) => {
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset), sort: sortBy })
    const cutoff = timeframeCutoff(timeframe)
    if (cutoff) params.set("start_date", localDateKey(cutoff))
    selectedAccounts.forEach(id => params.append('account_id', id))
    selectedCategories.forEach(category => params.append('category', category))
    const query = deferredSearch.trim()
    if (query) params.set('q', query)
    if (deferredMin) params.set('min_amount', deferredMin)
    if (deferredMax) params.set('max_amount', deferredMax)
    if (selectedType !== 'all') params.set('type', selectedType)
    return params.toString()
  }, [timeframe, selectedAccounts, selectedCategories, deferredSearch, deferredMin, deferredMax, selectedType, sortBy])

  // Fetch transactions with pagination
  const fetchTransactions = useCallback(async (offset = 0, append = false, background = false) => {
    try {
      if (background) setRefreshing(true)
      else if (offset === 0) setLoading(true)
      else setLoadingMore(true)

      const res = await fetch(`/api/transactions?${buildTransactionParams(offset, PAGE_SIZE)}`)
      if (res.ok) {
        const data = await res.json()
        const newTx = data.data.transactions || []
        setTransactions(append ? (prev => [...prev, ...newTx]) : () => newTx)
        setHasMore(data.data.hasMore)
        setTotalCount(data.data.total)
      }
    } catch (err) {
      console.error('Error fetching transactions:', err)
    } finally {
      if (background) setRefreshing(false)
      else {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }, [buildTransactionParams])

  const firstFilterFetch = useRef(true)

  useEffect(() => {
    const background = !firstFilterFetch.current
    firstFilterFetch.current = false
    void fetchTransactions(0, false, background)
  }, [fetchTransactions])

  // Load more transactions
  const loadMore = useCallback(() => {
    if (!loadingMore && hasMore) {
      fetchTransactions(transactions.length, true)
    }
  }, [loadingMore, hasMore, transactions.length, fetchTransactions])

  useEffect(() => {
    if (window.innerWidth < 768) setShowCategoryPanel(false)
  }, [])

  // Intersection observer for infinite scroll
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMore && !loadingMore && !loading) {
          loadMore()
        }
      },
      { threshold: 0.1 }
    )
    
    if (loadMoreRef.current) {
      observer.observe(loadMoreRef.current)
    }
    
    return () => observer.disconnect()
  }, [hasMore, loadingMore, loading, loadMore])

  useEffect(() => {
    // Restore from cache instantly to avoid loading flash
    const cachedAccounts = readCache<any[]>('accounts')
    const cachedOverrides = readCache<Array<{ merchant_name: string; category: string }>>('overrides')
    const cachedStats = readCache<any>('stats_all')
    const cachedIncome = readCache<number>('monthlyIncome')
    const cachedTakeHome = readCache<number>('takeHomePay')
    const cachedHours = readCache<number>('hoursPerWeek')

    if (cachedAccounts) setAccounts(cachedAccounts)
    if (cachedOverrides) {
      const map = new Map<string, string>()
      for (const o of cachedOverrides) map.set(o.merchant_name, o.category)
      setMerchantOverrides(map)
    }
    if (cachedStats) setServerStats(cachedStats)
    if (cachedIncome) setMonthlyIncome(cachedIncome)
    if (cachedTakeHome) setTakeHomePay(cachedTakeHome)
    if (cachedHours) setHoursPerWeek(cachedHours)

    // Then refresh in background
    const fetchData = async () => {
      try {
        const [accRes, overridesRes, settingsRes, statsRes] = await Promise.all([
          fetch('/api/accounts'),
          fetch('/api/merchant-categories'),
          fetch('/api/user/settings'),
          fetch(`/api/stats?time_range=${timeframe}`),
        ])

        if (accRes.ok) {
          const accData = await accRes.json()
          const accs = accData.data.accounts || []
          setAccounts(accs)
          writeCache('accounts', accs)
        }

        if (overridesRes.ok) {
          const overridesData = await overridesRes.json()
          const map = new Map<string, string>()
          const overridesList: Array<{ merchant_name: string; category: string }> = []
          if (overridesData.data) {
            for (const o of overridesData.data) {
              map.set(o.merchant_name, o.category)
              overridesList.push({ merchant_name: o.merchant_name, category: o.category })
            }
          }
          setMerchantOverrides(map)
          writeCache('overrides', overridesList)
        }

        if (settingsRes.ok) {
          const settingsData = await settingsRes.json()
          const prefs = settingsData.data?.preferences || {}
          const income = prefs.monthlyIncome || 0
          const hours = prefs.hoursPerWeek || 40
          const deductions = prefs.deductions || {}
          const totalDeductions =
            Number(deductions.retirement || 0) +
            Number(deductions.healthInsurance || 0) +
            Number(deductions.hsa || 0) +
            Number(deductions.dentalVision || 0) +
            Number(deductions.otherPreTax || 0)
          let takeHome = Number(prefs.takeHomePay || 0)
          const zipCode = settingsData.data?.zipCode
          if (takeHome <= 0 && income > 0 && zipCode) {
            const estimate = estimateTaxes(income * 12, zipCode)
            takeHome = Math.max(0, estimate.monthlyTakeHome - totalDeductions)
          }
          setMonthlyIncome(income)
          setTakeHomePay(takeHome)
          setHoursPerWeek(hours)
          writeCache('monthlyIncome', income)
          writeCache('takeHomePay', takeHome)
          writeCache('hoursPerWeek', hours)
        }
        
        if (statsRes.ok) {
          const statsData = await statsRes.json()
          setServerStats(statsData.data)
          writeCache('stats_all', statsData.data)
        }
        
      } catch (err) {
        console.error('Error fetching data:', err)
        setLoading(false)
      }
    }
    fetchData()
  }, [readCache, writeCache])
  
  // Refetch stats when timeframe changes (but not on initial load)
  const [initialLoadDone, setInitialLoadDone] = useState(false)
  useEffect(() => {
    if (!initialLoadDone) {
      setInitialLoadDone(true)
      return
    }
    const fetchStats = async () => {
      try {
        const statsRes = await fetch(`/api/stats?time_range=${timeframe}`)
        if (statsRes.ok) {
          const statsData = await statsRes.json()
          setServerStats(statsData.data)
        }
      } catch (err) {
        console.error('Error fetching stats:', err)
      }
    }
    fetchStats()
  }, [timeframe, initialLoadDone])

  const getAccountName = (accountId: string) => {
    const account = accounts.find(a => a.id === accountId)
    return account ? account.name : 'Unknown'
  }

  const isExpense = (tx: any) => classifyTransaction(Number(tx.amount), autoCategorize(tx.name, merchantOverrides), tx.account?.type) === 'expense'

  const getCategory = (tx: any) => autoCategorize(tx.name, merchantOverrides)

  // Compute client-side date cutoff from unified timeframe
  const getTimeframeCutoff = useCallback((): Date | null => {
    if (timeframe === 'all') return null
    const now = new Date()
    if (timeframe === 'weekly') {
      const d = new Date()
      const day = d.getDay()
      const diff = d.getDate() - day + (day === 0 ? -6 : 1)
      d.setDate(diff)
      d.setHours(0, 0, 0, 0)
      return d
    }
    if (timeframe === 'monthly') return new Date(now.getFullYear(), now.getMonth(), 1)
    if (timeframe === 'yearly') return new Date(now.getFullYear(), 0, 1)
    if (timeframe.startsWith('last_')) {
      const days = parseInt(timeframe.replace('last_', ''))
      const d = new Date()
      d.setDate(d.getDate() - days)
      d.setHours(0, 0, 0, 0)
      return d
    }
    return null
  }, [timeframe])

  // Filter transactions
  const filteredTx = useMemo(() => {
    const cutoff = getTimeframeCutoff()
    const cutoffKey = cutoff ? localDateKey(cutoff) : null
    const query = deferredSearch.trim().toLowerCase()
    const min = deferredMin ? Number(deferredMin) : null
    const max = deferredMax ? Number(deferredMax) : null
    const accountFilter = selectedAccounts.length ? new Set(selectedAccounts) : null
    const categoryFilter = selectedCategories.length ? new Set(selectedCategories) : null

    return transactions.filter(tx => {
      if (query && !tx.name.toLowerCase().includes(query)) return false
      if (cutoffKey && tx.date.slice(0, 10) < cutoffKey) return false

      const kind = classifyTransaction(Number(tx.amount), getCategory(tx), tx.account?.type)
      if (selectedType === 'spending' && kind !== 'expense') return false
      if (selectedType === 'income' && kind !== 'income') return false
      if (selectedType === 'transfers' && kind !== 'transfer') return false
      if (selectedType === 'refunds' && kind !== 'refund') return false

      if (accountFilter && !accountFilter.has(tx.account_id)) return false
      if (categoryFilter && !categoryFilter.has(getCategory(tx))) return false

      const amount = Math.abs(tx.amount)
      if (min !== null && amount < min) return false
      if (max !== null && amount > max) return false

      return true
    })
  }, [transactions, deferredSearch, deferredMin, deferredMax, getTimeframeCutoff, selectedType, selectedAccounts, selectedCategories, merchantOverrides])

  const mergedTx = useMemo(
    () => mergeCardPayments(filteredTx, (name) => autoCategorize(name, merchantOverrides)),
    [filteredTx, merchantOverrides],
  )
  const displayTotalCount = hasMore ? totalCount : Math.max(0, totalCount - (filteredTx.length - mergedTx.length))

  const sortedTx = useMemo(() => {
    const copy = [...mergedTx]
    switch (sortBy) {
      case 'date_asc':
        return copy.sort((a, b) => a.tx.date.localeCompare(b.tx.date))
      case 'amount_desc':
        return copy.sort((a, b) => Math.abs(b.tx.amount) - Math.abs(a.tx.amount))
      case 'amount_asc':
        return copy.sort((a, b) => Math.abs(a.tx.amount) - Math.abs(b.tx.amount))
      case 'merchant_asc':
        return copy.sort((a, b) => a.tx.name.localeCompare(b.tx.name))
      case 'merchant_desc':
        return copy.sort((a, b) => b.tx.name.localeCompare(a.tx.name))
      default:
        return copy.sort((a, b) => b.tx.date.localeCompare(a.tx.date))
    }
  }, [mergedTx, sortBy])

  const isDateSort = sortBy === 'date_desc' || sortBy === 'date_asc'

  const grouped = useMemo(() => {
    if (!isDateSort) return null
    const map = new Map<string, DisplayTransaction[]>()
    sortedTx.forEach(item => {
      const key = item.tx.date.slice(0, 10)
      const existing = map.get(key)
      if (existing) existing.push(item)
      else map.set(key, [item])
    })
    const dates = Array.from(map.keys()).sort((a, b) =>
      sortBy === 'date_desc' ? b.localeCompare(a) : a.localeCompare(b)
    )
    return { map, dates }
  }, [sortedTx, isDateSort, sortBy])

  const groupedByDate = grouped?.map
  const dates = grouped?.dates ?? []

  // Use server-computed all-time stats (much more efficient)
  const totalSpending = serverStats?.total_spent || 0
  const totalIncome = serverStats?.total_income || 0
  const avgTransaction = serverStats?.avg_transaction || 0
  
  // Use server-computed category breakdown for the panel
  const serverCategoryBreakdown = serverStats?.category_breakdown || []

  const accountOptions = useMemo(
    () => accounts.map(account => ({ value: account.id, label: account.name })),
    [accounts],
  )

  const categoryOptions = useMemo(() => {
    const names = new Set<string>([...CATEGORIES, 'Uncategorized'])
    serverCategoryBreakdown.forEach(category => names.add(category.name))
    return Array.from(names)
      .sort((a, b) => a.localeCompare(b))
      .map(name => ({ value: name, label: name }))
  }, [serverCategoryBreakdown])

  const hasFilters = Boolean(
    searchQuery || minAmount || maxAmount || selectedAccounts.length || selectedCategories.length || selectedType !== 'all'
  )

  const clearFilters = () => {
    setSearchQuery('')
    setMinAmount('')
    setMaxAmount('')
    setSelectedAccounts([])
    setSelectedCategories([])
    setSelectedType('all')
  }

  const toggleCategory = (name: string) => {
    setSelectedCategories(prev =>
      prev.includes(name) ? prev.filter(category => category !== name) : [...prev, name]
    )
  }

  // Category override handler
  const handleCategoryOverride = async (txName: string, newCategory: string) => {
    try {
      const res = await fetch('/api/merchant-categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ merchant_name: txName.toLowerCase(), category: newCategory }),
      })
      if (res.ok) {
        setMerchantOverrides(prev => {
          const next = new Map(prev)
          next.set(txName.toLowerCase(), newCategory)
          return next
        })
      }
    } catch (err) {
      console.error('Error saving category override:', err)
    }
  }

  // Bulk category assign
  const handleBulkCategoryAssign = async () => {
    if (!bulkCategory || selectedTxIds.size === 0) return
    const names = new Set<string>()
    transactions.forEach(tx => {
      if (selectedTxIds.has(tx.id)) names.add(tx.name.toLowerCase())
    })
    for (const name of Array.from(names)) {
      await handleCategoryOverride(name, bulkCategory)
    }
    setSelectedTxIds(new Set())
    setBulkCategory('')
  }

  const hasSelection = selectedTxIds.size > 0

  // AI auto-categorize: selected items if any, otherwise all uncategorized
  const handleAiCategorize = async () => {
    setAiCategorizing(true)
    try {
      let uniqueNames: string[]

      if (hasSelection) {
        // Categorize only selected transactions that are still uncategorized
        const selectedNames = new Set<string>()
        for (const tx of transactions) {
          if (selectedTxIds.has(tx.id)) {
            // Only include merchants that are still uncategorized
            if (autoCategorize(tx.name, merchantOverrides) === 'Uncategorized') {
              selectedNames.add(tx.name)
            }
          }
        }
        // If all selected are already categorized, fall through to re-categorize all selected names
        if (selectedNames.size === 0) {
          for (const tx of transactions) {
            if (selectedTxIds.has(tx.id)) selectedNames.add(tx.name)
          }
        }
        uniqueNames = Array.from(selectedNames)
        setAiProgress({ current: 0, total: uniqueNames.length, phase: `Categorizing ${uniqueNames.length} merchants...` })
      } else {
        // Default: fetch ALL and find uncategorized
        setAiProgress({ current: 0, total: 0, phase: 'Fetching transactions...' })
        const FETCH_PAGE = 200
        const allNames = new Set<string>()
        let offset = 0
        let fetchMore = true

        while (fetchMore) {
          const res = await fetch(`/api/transactions?limit=${FETCH_PAGE}&offset=${offset}`)
          if (!res.ok) break
          const data = await res.json()
          const txns = data.data.transactions || []
          for (const tx of txns) {
            if (autoCategorize(tx.name, merchantOverrides) === 'Uncategorized') {
              allNames.add(tx.name)
            }
          }
          fetchMore = data.data.hasMore
          offset += txns.length
          setAiProgress({ current: offset, total: data.data.total, phase: `Scanning transactions (${offset}/${data.data.total})...` })
        }
        uniqueNames = Array.from(allNames)
      }

      if (uniqueNames.length === 0) {
        setAiProgress(null)
        setAiCategorizing(false)
        return
      }

      // Collect all new overrides first, then batch update state once at the end
      const newOverrides = new Map<string, string>()
      const totalNames = uniqueNames.length

      // Process in batches of 25 for more reliable AI responses
      const BATCH_SIZE = 25
      for (let i = 0; i < uniqueNames.length; i += BATCH_SIZE) {
        const batch = uniqueNames.slice(i, i + BATCH_SIZE)
        setAiProgress({ current: i, total: totalNames, phase: `Categorizing merchants (${i}/${totalNames})...` })

        const res = await fetch('/api/ai/categorize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ names: batch }),
        })

        if (!res.ok) {
          console.error('AI categorize request failed:', res.status)
          continue
        }

        const data = await res.json()
        if (data.success && data.data) {
          // Collect results for batch save
          for (const [name, category] of Object.entries(data.data)) {
            if (category && category !== 'Uncategorized') {
              newOverrides.set(name.toLowerCase(), category as string)
            }
          }
        }
      }

      setAiProgress({ current: totalNames, total: totalNames, phase: 'Saving categories...' })

      // Batch save all overrides to database (parallel, limited concurrency)
      if (newOverrides.size > 0) {
        const entries = Array.from(newOverrides.entries())
        const SAVE_BATCH_SIZE = 10 // Save 10 at a time to avoid overwhelming the server
        for (let i = 0; i < entries.length; i += SAVE_BATCH_SIZE) {
          const saveBatch = entries.slice(i, i + SAVE_BATCH_SIZE)
          await Promise.all(
            saveBatch.map(([name, category]) =>
              fetch('/api/merchant-categories', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ merchant_name: name, category }),
              }).catch(err => console.error('Error saving category:', err))
            )
          )
        }

        // Single state update at the end
        setMerchantOverrides(prev => {
          const next = new Map(prev)
          newOverrides.forEach((category, name) => next.set(name, category))
          return next
        })
      }
    } catch (err) {
      console.error('Error auto-categorizing:', err)
    } finally {
      setAiCategorizing(false)
      setAiProgress(null)
    }
  }

  // Build a flat list of tx ids in display order for shift-click range selection
  const flatTxIds = useMemo(() => {
    const items = grouped
      ? grouped.dates.flatMap(date => grouped.map.get(date) || [])
      : sortedTx
    return items.flatMap(item => item.ids)
  }, [grouped, sortedTx])

  const handleTxClick = (txIds: string[], e: React.MouseEvent) => {
    const currentIndex = flatTxIds.indexOf(txIds[0])
    const allSelected = txIds.every(id => selectedTxIds.has(id))

    if (e.shiftKey && lastClickedIndexRef.current >= 0) {
      // Shift-click: select range between last clicked and current
      const start = Math.min(lastClickedIndexRef.current, currentIndex)
      const end = Math.max(lastClickedIndexRef.current, currentIndex)
      const rangeIds = flatTxIds.slice(start, end + 1)
      setSelectedTxIds(prev => {
        const next = new Set(prev)
        rangeIds.forEach(id => next.add(id))
        return next
      })
    } else {
      // Ctrl/Cmd-click toggles without clearing; plain click toggles the item
      setSelectedTxIds(prev => {
        const next = new Set(prev)
        txIds.forEach(id => allSelected ? next.delete(id) : next.add(id))
        return next
      })
    }
    lastClickedIndexRef.current = currentIndex
  }

  const toggleDaySelection = (dayItems: DisplayTransaction[]) => {
    const dayIds = dayItems.flatMap(item => item.ids)
    const allSelected = dayIds.every(id => selectedTxIds.has(id))
    setSelectedTxIds(prev => {
      const next = new Set(prev)
      dayIds.forEach(id => allSelected ? next.delete(id) : next.add(id))
      return next
    })
  }

  const selectAll = () => {
    const allIds = flatTxIds
    const allSelected = allIds.length > 0 && allIds.every(id => selectedTxIds.has(id))
    if (allSelected) {
      setSelectedTxIds(new Set())
    } else {
      setSelectedTxIds(new Set(allIds))
    }
  }

  const handleCategoryChange = async (names: string[], newCategory: string) => {
    for (const name of names) await handleCategoryOverride(name, newCategory)
  }

  const renderTransactionRow = (item: DisplayTransaction) => {
    const amount = Math.abs(item.tx.amount)
    return (
      <TransactionRow
        key={item.key}
        item={item}
        amount={amount}
        timeCostIncome={takeHomePay > 0 ? takeHomePay : monthlyIncome}
        hoursPerWeek={hoursPerWeek}
        showTimeCost={showTimeCost}
        selected={item.ids.every(id => selectedTxIds.has(id))}
        onRowClick={(e) => handleTxClick(item.ids, e)}
        onCategoryChange={handleCategoryChange}
      />
    )
  }

  if (loading) {
    return (
      <div className="w-full p-4 sm:p-6 lg:p-8">
        <div className="animate-pulse space-y-4">
          <div className="h-8 bg-muted rounded w-1/4"></div>
          <div className="h-64 bg-muted rounded"></div>
        </div>
      </div>
    )
  }

  return (
    <div className="w-full p-4 sm:p-6 lg:p-8 space-y-4 sm:space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-emerald-400">Transactions</h1>
          <p className="text-sm text-muted-foreground/80 mt-1">{displayTotalCount.toLocaleString()} transactions</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={timeframe}
            onChange={(e) => setTimeframe(e.target.value)}
            className="px-3 py-1.5 bg-input/10 border border-border/10 rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
          >
            <optgroup label="Calendar">
              <option value="weekly">This Week</option>
              <option value="monthly">This Month</option>
              <option value="yearly">This Year</option>
            </optgroup>
            <optgroup label="Rolling">
              <option value="last_7">Last 7 Days</option>
              <option value="last_30">Last 30 Days</option>
              <option value="last_90">Last 90 Days</option>
              <option value="last_365">Last 365 Days</option>
            </optgroup>
            <option value="all">All Time</option>
          </select>
          <button
            onClick={() => setShowCustomize(!showCustomize)}
            className={`btn-ghost text-sm flex items-center gap-1.5 border ${
              showCustomize ? 'border-emerald-500 text-emerald-400' : 'border-border/10'
            }`}
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" />
            </svg>
            Customize
          </button>
        </div>
      </div>

      {/* Customize panel */}
      {showCustomize && (
        <div className="glass-card p-4 animate-fade-in-up">
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-3">Toggle sections:</p>
          <div className="flex flex-wrap gap-2">
            {[
              { key: 'stats', label: 'Quick Stats', state: showStats, set: setShowStats },
              { key: 'categories', label: 'Categories', state: showCategoryPanel, set: setShowCategoryPanel },
              { key: 'timeCost', label: 'Time Cost', state: showTimeCost, set: setShowTimeCost },
            ].map(item => (
              <button
                key={item.key}
                onClick={() => item.set(!item.state)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all border ${
                  item.state
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                    : 'bg-muted/50 border-border/10 text-muted-foreground/80'
                }`}
              >
                {item.state ? '\u2713' : '\u25cb'} {item.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Quick Stats + Category Breakdown - combined compact card */}
      {(showStats || (showCategoryPanel && serverCategoryBreakdown.length > 0)) && (
        <div className="glass-card p-4 animate-fade-in-up space-y-3">
          {/* Stats row */}
          {showStats && (
            <div className="flex items-center gap-4 flex-wrap">
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground/80">Spent</span>
                <span className="text-sm font-bold text-rose-400">{formatCurrency(totalSpending)}</span>
              </div>
              <div className="w-px h-4 bg-muted hidden sm:block" />
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground/80">Income</span>
                <span className="text-sm font-bold text-emerald-400">{formatCurrency(totalIncome)}</span>
              </div>
              <div className="w-px h-4 bg-muted hidden sm:block" />
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground/80">Avg</span>
                <span className="text-sm font-bold text-blue-400">{formatCurrency(avgTransaction)}</span>
              </div>
              <span className="text-[0.625rem] text-muted-foreground/60 ml-auto">
                {{ weekly: 'This week', monthly: 'This month', yearly: 'This year', last_7: 'Last 7 days', last_30: 'Last 30 days', last_90: 'Last 90 days', last_365: 'Last 365 days', all: 'All time' }[timeframe] || 'All time'}
              </span>
            </div>
          )}

          {/* Category breakdown - expandable 2-col grid */}
          {showCategoryPanel && serverCategoryBreakdown.length > 0 && (
            <>
              {showStats && <div className="border-t border-border/10" />}
              <div className="flex items-center justify-between">
                <h3 className="text-[0.625rem] font-semibold text-muted-foreground/80 uppercase tracking-wider">Categories</h3>
                <div className="flex items-center gap-2">
                  {selectedCategories.length > 0 && (
                    <button onClick={() => setSelectedCategories([])} className="text-[0.625rem] text-emerald-400 hover:text-emerald-300">
                      Clear
                    </button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
                {(showAllCategories ? serverCategoryBreakdown : serverCategoryBreakdown.slice(0, 8)).map(cat => {
                  const maxAmount = serverCategoryBreakdown[0]?.spent || 1
                  const pct = (cat.spent / maxAmount) * 100
                  return (
                    <button
                      key={cat.name}
                      onClick={() => toggleCategory(cat.name)}
                      className={`text-left ${
                        selectedCategories.length === 0 || selectedCategories.includes(cat.name) ? 'opacity-100' : 'opacity-40 hover:opacity-70'
                      } transition-opacity`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <div className={`w-2 h-2 rounded-full bg-gradient-to-r ${CATEGORY_COLORS[cat.name] || 'from-muted-foreground/50 to-muted-foreground/30'} flex-shrink-0`} />
                          <span className="text-xs text-foreground/90 truncate">{cat.name}</span>
                          <span className="text-[0.625rem] text-muted-foreground/60">{cat.count}</span>
                        </div>
                        <span className="text-xs font-medium text-foreground tabular-nums ml-2">{formatCurrency(cat.spent)}</span>
                      </div>
                      <div className="h-1 bg-muted/60 rounded-full overflow-hidden mt-0.5 ml-3.5">
                        <div
                          className={`h-full bg-gradient-to-r ${CATEGORY_COLORS[cat.name] || 'from-muted-foreground/50 to-muted-foreground/30'} rounded-full transition-all duration-500`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </button>
                  )
                })}
              </div>
              {serverCategoryBreakdown.length > 8 && (
                <button
                  onClick={() => setShowAllCategories(!showAllCategories)}
                  className="text-[0.625rem] text-emerald-400 hover:text-emerald-300 transition-colors mt-1 flex items-center gap-1 mx-auto"
                >
                  {showAllCategories ? (
                    <>
                      <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" /></svg>
                      Show less
                    </>
                  ) : (
                    <>
                      <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                      Show all {serverCategoryBreakdown.length} categories
                    </>
                  )}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* Filters + Transactions — unified card */}
      <div className="glass-card overflow-hidden">
        <div className="p-4 space-y-3">
        {(selectedAccounts.length > 0 || selectedCategories.length > 0) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-[0.6875rem] text-amber-200">
            {selectedAccounts.length > 0 && (
              <span className="flex flex-wrap items-center gap-1.5">
                <span>
                  Accounts: {selectedAccounts.map(id => accounts.find(account => account.id === id)?.name || id).join(", ")} · other accounts hidden
                </span>
                <button onClick={() => setSelectedAccounts([])} className="font-medium text-emerald-300 hover:text-emerald-200">
                  Show all accounts
                </button>
              </span>
            )}
            {selectedCategories.length > 0 && (
              <span className="flex flex-wrap items-center gap-1.5">
                <span>Categories: {selectedCategories.join(', ')}</span>
                <button onClick={() => setSelectedCategories([])} className="font-medium text-emerald-300 hover:text-emerald-200">
                  Show all categories
                </button>
              </span>
            )}
          </div>
        )}

        <div className="flex flex-wrap gap-3 items-center">
          <div className="flex-1 min-w-[200px]">
            <input
              type="text"
              placeholder="Search transactions..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full px-4 py-2 bg-input/10 border border-border/10 rounded-lg text-foreground placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
            />
          </div>

          <MultiSelectDropdown
            allLabel="All accounts"
            selectedSuffix="accounts"
            singularSuffix="account"
            options={accountOptions}
            selected={selectedAccounts}
            onChange={setSelectedAccounts}
            storageKey="txn_selected_accounts"
          />

          <MultiSelectDropdown
            allLabel="All categories"
            selectedSuffix="categories"
            singularSuffix="category"
            options={categoryOptions}
            selected={selectedCategories}
            onChange={setSelectedCategories}
            storageKey="txn_selected_categories"
          />

          <div className="flex gap-1 bg-muted/40 p-1 rounded-lg">
            {(['all', 'spending', 'income', 'transfers', 'refunds'] as const).map(type => (
              <button
                key={type}
                onClick={() => setSelectedType(type)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all capitalize ${
                  selectedType === type
                    ? 'bg-emerald-600 text-white'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {type}
              </button>
            ))}
          </div>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            aria-label="Sort transactions"
            className="px-3 py-2 bg-input/10 border border-border/10 rounded-lg text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
          >
            <option value="date_desc">Newest first</option>
            <option value="date_asc">Oldest first</option>
            <option value="amount_desc">Amount: high → low</option>
            <option value="amount_asc">Amount: low → high</option>
            <option value="merchant_asc">Merchant A → Z</option>
            <option value="merchant_desc">Merchant Z → A</option>
          </select>
        </div>

        {/* Amount range + AI categorize */}
        <div className="flex flex-wrap gap-3 items-center">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground/80">Amount:</span>
            <input
              type="number"
              placeholder="Min"
              value={minAmount}
              onChange={(e) => setMinAmount(e.target.value)}
              className="w-20 px-2 py-1.5 bg-input/10 border border-border/10 rounded-lg text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
            />
            <span className="text-xs text-muted-foreground/60">-</span>
            <input
              type="number"
              placeholder="Max"
              value={maxAmount}
              onChange={(e) => setMaxAmount(e.target.value)}
              className="w-20 px-2 py-1.5 bg-input/10 border border-border/10 rounded-lg text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
            />
          </div>

          <span className="text-[0.625rem] text-muted-foreground/60">{sortedTx.length} shown</span>
          {refreshing && <span className="text-[0.625rem] text-muted-foreground/60 animate-pulse">Updating...</span>}
          {hasFilters && (
            <button onClick={clearFilters} className="text-[0.625rem] text-muted-foreground/70 transition hover:text-foreground">
              Clear filters
            </button>
          )}

          <div className="ml-auto flex items-center gap-3">
            {aiProgress && (
              <div className="flex items-center gap-2 min-w-[200px]">
                <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-purple-500 to-purple-400 rounded-full transition-all duration-300"
                    style={{ width: `${aiProgress.total > 0 ? Math.round((aiProgress.current / aiProgress.total) * 100) : 0}%` }}
                  />
                </div>
                <span className="text-[0.625rem] text-muted-foreground whitespace-nowrap">{aiProgress.phase}</span>
              </div>
            )}
            <button
              onClick={handleAiCategorize}
              disabled={aiCategorizing}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-purple-600 hover:bg-purple-500 text-white text-xs font-medium rounded-lg transition-colors disabled:opacity-50"
            >
              <svg className={`w-3.5 h-3.5 ${aiCategorizing ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
              </svg>
              {aiCategorizing ? 'Categorizing...' : hasSelection ? `Categorize ${selectedTxIds.size} Selected` : 'Auto-Categorize All'}
            </button>
          </div>
        </div>
        </div>

        {/* Bulk Action Bar */}
        {selectedTxIds.size > 0 && (
          <div className="px-4 py-3 bg-emerald-500/5 border-t border-emerald-500/20 flex items-center gap-3">
            <span className="text-xs text-muted-foreground">{selectedTxIds.size} selected</span>
            <select
              value={bulkCategory}
              onChange={(e) => setBulkCategory(e.target.value)}
              className="px-2 py-1.5 bg-input/10 border border-border/10 rounded-lg text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
            >
              <option value="">Assign category...</option>
              {CATEGORIES.map(cat => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
            <button
              onClick={handleBulkCategoryAssign}
              disabled={!bulkCategory}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium rounded-lg transition-colors disabled:opacity-50"
            >
              Apply
            </button>
            <button
              onClick={() => setSelectedTxIds(new Set())}
              className="text-xs text-muted-foreground/80 hover:text-foreground/90 ml-auto"
            >
              Clear selection
            </button>
          </div>
        )}

        {/* Transactions List */}
        {sortedTx.length === 0 ? (
          <div className="p-8 sm:p-12 text-center border-t border-border/10">
            <p className="text-muted-foreground">No transactions found. Try adjusting your filters.</p>
            {(selectedAccounts.length > 0 || selectedCategories.length > 0) && (
              <button
                onClick={() => { setSelectedAccounts([]); setSelectedCategories([]) }}
                className="btn-primary mt-3 text-xs"
              >
                Show all accounts & categories
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Select all header */}
            <div className="px-5 py-2 bg-muted/30 border-t border-b border-border/10 flex items-center gap-3">
              <input
                type="checkbox"
                checked={flatTxIds.length > 0 && flatTxIds.every(id => selectedTxIds.has(id))}
                onChange={selectAll}
                className="rounded border-border/10 bg-muted text-emerald-500 focus:ring-emerald-500/50"
              />
              <span className="text-xs text-muted-foreground/80">Select all</span>
              {selectedTxIds.size > 0 && (
                <span className="text-xs text-muted-foreground ml-auto">
                  {selectedTxIds.size} selected · <span className="text-muted-foreground/60">Shift+click for range, Ctrl+click to toggle</span>
                </span>
              )}
            </div>

            {isDateSort ? (dates.map((date, dateIdx) => {
              const dayTransactions = groupedByDate?.get(date) || []
              const dayLabel = new Date(date + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" })
              const dayTotal = dayTransactions.filter(item => isExpense(item.tx)).reduce((sum, item) => sum + Math.abs(item.tx.amount), 0)

              return (
                <div key={date}>
                  {/* Day separator header */}
                  <div className={`px-5 py-2.5 bg-muted/50 flex items-center justify-between ${dateIdx > 0 ? 'border-t border-border/10' : ''} border-b border-border/10`}>
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={dayTransactions.every(item => item.ids.every(id => selectedTxIds.has(id)))}
                        onChange={() => toggleDaySelection(dayTransactions)}
                        className="rounded border-border/10 bg-muted text-emerald-500 focus:ring-emerald-500/50"
                      />
                      <h3 className="text-sm font-semibold text-foreground/90">{dayLabel}</h3>
                      <span className="text-xs text-muted-foreground/60">{dayTransactions.length} txns</span>
                    </div>
                    <span className="text-sm text-muted-foreground/80">{formatCurrency(dayTotal)} spent</span>
                  </div>

                  <div className="divide-y divide-border/10">
                    {dayTransactions.map(renderTransactionRow)}
                  </div>
                </div>
              )
            })) : (
              <div className="divide-y divide-border/10">
                {sortedTx.map(renderTransactionRow)}
              </div>
            )}
          </>

        )}
        
        {/* Infinite scroll trigger / Load more */}
        <div ref={loadMoreRef} className="py-4">
          {loadingMore && (
            <div className="flex items-center justify-center gap-2 text-muted-foreground/80">
              <svg className="w-4 h-4 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              <span className="text-sm">Loading more...</span>
            </div>
          )}
          {!hasMore && transactions.length > 0 && (
            <p className="text-center text-sm text-muted-foreground/60">
              Showing all {displayTotalCount.toLocaleString()} transactions
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

// Transaction row with inline category editing + shift/ctrl-click support
function TransactionRow({
  item, amount, timeCostIncome, hoursPerWeek, showTimeCost, selected, onRowClick, onCategoryChange
}: {
  item: DisplayTransaction; amount: number;
  timeCostIncome: number; hoursPerWeek: number; showTimeCost: boolean; selected: boolean;
  onRowClick: (e: React.MouseEvent) => void; onCategoryChange: (names: string[], category: string) => void
}) {
  const tx = item.tx
  const category = item.category
  const cardPayment = item.isCardPayment
  const transfer = !cardPayment && isNonSpendingCategory(category)
  const kind = classifyTransaction(Number(tx.amount), category, tx.account?.type)
  const expense = kind === 'expense'
  const refund = kind === 'refund'
  const timeCost = showTimeCost && timeCostIncome > 0 && expense ? getTimeCost(amount, timeCostIncome, hoursPerWeek) : null
  const [editing, setEditing] = useState(false)
  const [saved, setSaved] = useState(false)

  const handleChange = async (newCat: string) => {
    await onCategoryChange(item.categoryNames, newCat)
    setEditing(false)
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  return (
    <div
      className={`cv-row px-5 py-3 hover:bg-muted/30 transition-colors group cursor-pointer select-none ${selected ? 'bg-emerald-500/5' : ''}`}
      onClick={(e) => {
        // Don't trigger row selection when interacting with the category dropdown or checkbox directly
        if ((e.target as HTMLElement).closest('select')) return
        onRowClick(e)
      }}
    >
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3 flex-1 min-w-0">
          <input
            type="checkbox"
            checked={selected}
            readOnly
            className="rounded border-border/10 bg-muted text-emerald-500 focus:ring-emerald-500/50 flex-shrink-0 pointer-events-none"
          />
          <div className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${
            cardPayment ? 'bg-orange-500/10' : transfer ? 'bg-blue-500/10' : refund ? 'bg-emerald-500/10' : expense ? 'bg-rose-500/10' : 'bg-emerald-500/10'
          }`}>
            <svg className={`w-4 h-4 ${cardPayment ? 'text-orange-400' : transfer ? 'text-blue-400' : refund ? 'text-emerald-400' : expense ? 'text-rose-400' : 'text-emerald-400'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              {cardPayment ? (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
              ) : transfer ? (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h11m0 0l-3-3m3 3l-3 3M16 17H5m0 0l3 3m-3-3l3-3" />
              ) : refund ? (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 14l-4-4m0 0l4-4m-4 4h11a4 4 0 010 8h-1" />
              ) : expense ? (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
              ) : (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1" />
              )}
            </svg>
          </div>

          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-foreground truncate">{item.displayName}</p>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-xs text-muted-foreground/80">{item.accountLabel}</span>
              <span className="text-muted-foreground/50">|</span>
              {editing ? (
                <select
                  autoFocus
                  value={category}
                  onChange={(e) => handleChange(e.target.value)}
                  onBlur={() => setEditing(false)}
                  className="text-xs bg-muted border border-border/10 rounded px-1.5 py-0.5 text-foreground focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
                >
                  {CATEGORIES.map(cat => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                  <option value="Uncategorized">Uncategorized</option>
                </select>
              ) : (
                <button
                  onClick={() => setEditing(true)}
                  className={`text-xs hover:text-emerald-400 transition-colors ${cardPayment ? 'text-orange-400/80' : 'text-muted-foreground/80'}`}
                >
                  {saved ? (
                    <span className="text-emerald-400">Saved!</span>
                  ) : (
                    category
                  )}
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="pl-12 text-right sm:pl-0">
          <p className={`text-sm font-semibold tabular-nums ${
            cardPayment ? 'text-orange-400' : transfer ? 'text-muted-foreground' : refund ? 'text-emerald-400' : expense ? 'text-rose-400' : 'text-emerald-400'
          }`}>
            {cardPayment ? '⇄ ' : transfer ? '⇄ ' : refund ? '↩ ' : expense ? '-' : '+'}{formatCurrency(amount)}
          </p>
          {timeCost && (
            <p className="text-[0.625rem] text-muted-foreground/60 mt-0.5">{timeCost.label}</p>
          )}
        </div>
      </div>
    </div>
  )
}
