'use client'
import { autoCategorize } from '@/lib/utils/autoCategorizer'
import { classifyTransaction } from '@/lib/utils/transactionClassification'

import React, { useMemo, useRef, useState } from 'react'
import { formatCurrency } from '../utils/formatters'

interface SpendingTransaction {
  name: string
  amount: number
  date: string
}

interface SpendingStreaksProps {
  transactions: SpendingTransaction[]
}

interface DayCell {
  date: string
  dow: number
  spent: number
  count: number
  topName?: string
  topAmount?: number
  future: boolean
}

interface WeekColumn {
  days: DayCell[]
  label?: string
}

const WEEKS = 53
const DAY_LABELS = ['', 'Mon', '', 'Wed', '', 'Fri', '']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const LEVEL_CLASSES = [
  'bg-foreground/5',
  'bg-emerald-500/10',
  'bg-emerald-500/20',
  'bg-emerald-500/40',
  'bg-emerald-500/60',
]

const localDateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

export default function SpendingStreaks({ transactions }: SpendingStreaksProps) {
  const cardRef = useRef<HTMLDivElement>(null)
  const [hovered, setHovered] = useState<{ cell: DayCell; x: number; y: number; width: number } | null>(null)

  const { weeks, currentStreak, bestStreak, spendingDays, thresholds } = useMemo(() => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const todayKey = localDateKey(today)

    // Exactly 53 Sunday-aligned weeks, ending on this week's Saturday.
    const end = new Date(today)
    end.setDate(today.getDate() + (6 - today.getDay()))
    const start = new Date(end)
    start.setDate(end.getDate() - (WEEKS * 7 - 1))
    const startKey = localDateKey(start)
    const endKey = localDateKey(end)

    const daily = new Map<string, { spent: number; count: number; topName?: string; topAmount: number }>()
    transactions.forEach(tx => {
      if (tx.amount <= 0) return
      const category = autoCategorize(tx.name || 'Unknown')
      if (classifyTransaction(Number(tx.amount), category) !== 'expense') return
      const key = tx.date.slice(0, 10)
      if (key < startKey || key > endKey) return

      const amount = Math.abs(tx.amount)
      const entry = daily.get(key) || { spent: 0, count: 0, topAmount: 0 }
      entry.spent += amount
      entry.count += 1
      if (amount > entry.topAmount) {
        entry.topAmount = amount
        entry.topName = tx.name
      }
      daily.set(key, entry)
    })

    const weeks: WeekColumn[] = []
    let lastMonth = -1
    for (let week = 0; week < WEEKS; week++) {
      const days: DayCell[] = []
      let label: string | undefined

      for (let dow = 0; dow < 7; dow++) {
        const date = new Date(start)
        date.setDate(start.getDate() + week * 7 + dow)
        const key = localDateKey(date)
        const data = daily.get(key)

        if (dow === 0 && date.getMonth() !== lastMonth) {
          label = MONTHS[date.getMonth()]
          lastMonth = date.getMonth()
        }

        days.push({
          date: key,
          dow,
          spent: data?.spent || 0,
          count: data?.count || 0,
          topName: data?.topName,
          topAmount: data?.topAmount,
          future: key > todayKey,
        })
      }

      weeks.push({ days, label })
    }

    const nonZero = Array.from(daily.values()).map(entry => entry.spent).filter(value => value > 0).sort((a, b) => a - b)
    const quantile = (p: number) =>
      nonZero.length ? nonZero[Math.min(nonZero.length - 1, Math.floor(p * nonZero.length))] : 0
    const thresholds = [quantile(0.25), quantile(0.5), quantile(0.75)]

    const elapsed = weeks.flatMap(week => week.days).filter(day => day.date <= todayKey)
    let currentStreak = 0
    for (let i = elapsed.length - 1; i >= 0; i--) {
      if (elapsed[i].spent === 0) currentStreak++
      else break
    }

    let bestStreak = 0
    let run = 0
    for (const day of elapsed) {
      if (day.spent === 0) {
        run++
        bestStreak = Math.max(bestStreak, run)
      } else {
        run = 0
      }
    }

    return { weeks, currentStreak, bestStreak, spendingDays: nonZero.length, thresholds }
  }, [transactions])

  const levelFor = (spent: number) => {
    if (spent <= 0) return 0
    if (spent <= thresholds[0]) return 1
    if (spent <= thresholds[1]) return 2
    if (spent <= thresholds[2]) return 3
    return 4
  }

  const showCell = (cell: DayCell, clientX: number, clientY: number) => {
    const rect = cardRef.current?.getBoundingClientRect()
    if (!rect) return
    setHovered({ cell, x: clientX - rect.left, y: clientY - rect.top, width: rect.width })
  }

  const cellLabel = (cell: DayCell) => {
    const date = new Date(`${cell.date}T12:00:00`).toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
    if (cell.future) return `${date}: future day`
    if (cell.count === 0) return `${date}: no spending`
    const txLabel = cell.count === 1 ? '1 transaction' : `${cell.count} transactions`
    return `${date}: ${formatCurrency(cell.spent)} (${txLabel})`
  }

  return (
    <div ref={cardRef} className="glass-card relative p-3 sm:p-4 animate-fade-in-up">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground/90">Spending Activity</h3>
          <span className="rounded-full bg-foreground/5 px-2 py-0.5 text-[0.5625rem] font-medium text-muted-foreground/70">
            {spendingDays} spending days · last 53 weeks
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {currentStreak > 0 && (
            <span className="rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[0.5625rem] font-medium text-emerald-300">
              {currentStreak}d no-spend streak
            </span>
          )}
          {bestStreak > currentStreak && (
            <span className="rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[0.5625rem] font-medium text-amber-300">
              Best {bestStreak}d
            </span>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <div className="min-w-[640px]">
          <div
            className="grid gap-[2px]"
            onMouseLeave={() => setHovered(null)}
            style={{ gridTemplateColumns: `20px repeat(${WEEKS}, minmax(0, 1fr))` }}
          >
            <div />
            {weeks.map((week, index) => (
              <div key={`month-${index}`} className="flex items-end justify-center overflow-hidden">
                {week.label && (
                  <span className="whitespace-nowrap text-[0.5rem] leading-none text-muted-foreground/60">
                    {week.label}
                  </span>
                )}
              </div>
            ))}

            {[0, 1, 2, 3, 4, 5, 6].map(dow => (
              <React.Fragment key={`dow-${dow}`}>
                <span className="self-center pr-0.5 text-right text-[0.5rem] leading-none text-muted-foreground/50">
                  {DAY_LABELS[dow]}
                </span>
                {weeks.map((week, col) => {
                  const cell = week.days[dow]
                  const level = levelFor(cell.spent)
                  return (
                    <div
                      key={`${col}-${dow}`}
                      role="gridcell"
                      tabIndex={0}
                      aria-label={cellLabel(cell)}
                      title={cellLabel(cell)}
                      className={`aspect-square rounded-[2px] transition-transform duration-150 hover:z-10 hover:scale-[1.6] focus:z-10 focus:scale-[1.6] focus:outline-none ${cell.future ? 'bg-foreground/[0.02]' : LEVEL_CLASSES[level]}`}
                      onMouseEnter={(event) => showCell(cell, event.clientX, event.clientY)}
                      onMouseMove={(event) => showCell(cell, event.clientX, event.clientY)}
                      onFocus={(event) => {
                        const rect = event.currentTarget.getBoundingClientRect()
                        showCell(cell, rect.left + rect.width / 2, rect.top)
                      }}
                      onClick={(event) => showCell(cell, event.clientX, event.clientY)}
                    />
                  )
                })}
              </React.Fragment>
            ))}
          </div>
        </div>
      </div>

      {hovered && (
        <div
          className="pointer-events-none absolute z-20 w-56 -translate-x-1/2 -translate-y-[calc(100%+8px)] rounded-xl border border-border/15 bg-popover/95 p-2.5 text-[0.625rem] shadow-xl backdrop-blur"
          style={{
            left: Math.max(150, Math.min(hovered.x, hovered.width - 150)),
            top: hovered.y,
          }}
        >
          <p className="font-semibold text-foreground">
            {new Date(`${hovered.cell.date}T12:00:00`).toLocaleDateString('en-US', {
              weekday: 'short',
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            })}
          </p>
          {hovered.cell.future ? (
            <p className="text-muted-foreground/80">Future day</p>
          ) : hovered.cell.count === 0 ? (
            <p className="text-muted-foreground/80">No spending</p>
          ) : (
            <>
              <p className="text-muted-foreground/80">
                {formatCurrency(hovered.cell.spent)} · {hovered.cell.count} {hovered.cell.count === 1 ? 'transaction' : 'transactions'}
              </p>
              {hovered.cell.topName && (
                <p className="mt-0.5 line-clamp-2 text-muted-foreground/60">
                  Largest: {hovered.cell.topName} ({formatCurrency(hovered.cell.topAmount || 0)})
                </p>
              )}
            </>
          )}
        </div>
      )}

      <div className="mt-2 flex items-center justify-end gap-1.5">
        <span className="text-[0.5625rem] text-muted-foreground/60">Less</span>
        {LEVEL_CLASSES.map(className => (
          <div key={className} className={`h-2.5 w-2.5 rounded-[2px] ${className}`} />
        ))}
        <span className="text-[0.5625rem] text-muted-foreground/60">More</span>
      </div>
    </div>
  )
}