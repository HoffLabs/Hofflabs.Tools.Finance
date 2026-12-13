'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { formatCurrency } from '../utils/formatters'
import { autoCategorize } from '@/lib/utils/autoCategorizer'
import { classifyTransaction } from '@/lib/utils/transactionClassification'

export interface AlertTransaction {
  name: string
  amount: number
  date: string
}

export interface TransactionAlert {
  type: 'large' | 'duplicate' | 'unusual' | 'frequency'
  severity: 'warning' | 'critical'
  title: string
  description: string
  amount?: number
  date?: string
}

export interface StoredAlert extends TransactionAlert {
  key: string
  dismissedAt: string
}

const STORAGE_KEY = 'finance-dismissed-alerts-v2'

export function transactionAlertKey(alert: TransactionAlert) {
  return `${alert.type}:${alert.title}:${alert.description}`
}

function computeAlerts(transactions: AlertTransaction[]): TransactionAlert[] {
  const result: TransactionAlert[] = []
  if (!transactions.length) return result

  const expenses = transactions.filter(tx => classifyTransaction(Number(tx.amount), autoCategorize(tx.name || 'Unknown')) === 'expense')
  const amounts = expenses.map(tx => Math.abs(tx.amount))
  const avg = amounts.reduce((sum, amount) => sum + amount, 0) / (amounts.length || 1)
  const stdDev = Math.sqrt(amounts.reduce((sum, amount) => sum + Math.pow(amount - avg, 2), 0) / (amounts.length || 1))
  const threshold = avg + stdDev * 2.5

  const recent = expenses.filter(tx => (Date.now() - new Date(tx.date).getTime()) / 86400000 < 30)

  recent.forEach(tx => {
    const amount = Math.abs(tx.amount)
    if (amount > threshold && amount > 100) {
      result.push({
        type: 'large',
        severity: amount > threshold * 2 ? 'critical' : 'warning',
        title: 'Unusually large transaction',
        description: `${tx.name} — ${formatCurrency(amount)} is significantly above your average of ${formatCurrency(avg)}`,
        amount,
        date: tx.date,
      })
    }
  })

  for (let i = 0; i < recent.length; i++) {
    for (let j = i + 1; j < recent.length; j++) {
      const a = recent[i]
      const b = recent[j]
      const sameAmount = Math.abs(Math.abs(a.amount) - Math.abs(b.amount)) < 0.01
      const sameName = a.name.toLowerCase() === b.name.toLowerCase()
      const dayDiff = Math.abs(new Date(a.date).getTime() - new Date(b.date).getTime()) / 86400000
      if (sameAmount && sameName && dayDiff <= 2 && dayDiff > 0) {
        result.push({
          type: 'duplicate',
          severity: 'critical',
          title: 'Possible duplicate charge',
          description: `${a.name} charged ${formatCurrency(Math.abs(a.amount))} twice within ${Math.ceil(dayDiff)} day(s)`,
          amount: Math.abs(a.amount),
          date: a.date,
        })
        break
      }
    }
  }

  const merchantFrequency: Record<string, number> = {}
  const last7 = recent.filter(tx => (Date.now() - new Date(tx.date).getTime()) / 86400000 < 7)
  last7.forEach(tx => {
    const name = tx.name.toLowerCase()
    merchantFrequency[name] = (merchantFrequency[name] || 0) + 1
  })
  Object.entries(merchantFrequency).forEach(([name, count]) => {
    if (count >= 5) {
      result.push({
        type: 'frequency',
        severity: 'warning',
        title: 'High transaction frequency',
        description: `${count} transactions at ${name} in the past 7 days`,
      })
    }
  })

  return result
}

export function useTransactionAlerts(transactions: AlertTransaction[]) {
  const alerts = useMemo(() => computeAlerts(transactions), [transactions])
  const [dismissed, setDismissed] = useState<StoredAlert[]>([])

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) setDismissed(parsed)
    } catch {
      // Ignore unavailable or malformed storage.
    }
  }, [])

  const persist = useCallback((next: StoredAlert[]) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore unavailable storage.
    }
  }, [])

  const dismiss = useCallback((alert: TransactionAlert) => {
    const key = transactionAlertKey(alert)
    setDismissed(prev => {
      if (prev.some(item => item.key === key)) return prev
      const next = [{ ...alert, key, dismissedAt: new Date().toISOString() }, ...prev]
      persist(next)
      return next
    })
  }, [persist])

  const restore = useCallback((key: string) => {
    setDismissed(prev => {
      const next = prev.filter(item => item.key !== key)
      persist(next)
      return next
    })
  }, [persist])

  const restoreAll = useCallback(() => {
    setDismissed([])
    persist([])
  }, [persist])

  const activeAlerts = alerts.filter(alert => !dismissed.some(item => item.key === transactionAlertKey(alert)))

  return {
    activeAlerts,
    pastAlerts: dismissed,
    dismissAlert: dismiss,
    restoreAlert: restore,
    restoreAllAlerts: restoreAll,
  }
}
