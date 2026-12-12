"use client"

import { useCountUp } from '../hooks/useCountUp'
import { formatCurrency } from '../utils/formatters'

interface StatCardProps {
  label: string
  value: number
  prefix?: string
  suffix?: string
  iconPath: string
  color: string
  subtext?: string
}

function EnhancedStatCard({ label, value, prefix = '', suffix = '', iconPath, color, subtext }: StatCardProps) {
  const animatedValue = useCountUp(value)
  
  const colorMap: Record<string, string> = {
    emerald: 'from-emerald-600/20 to-emerald-500/5 border-emerald-500/30 text-emerald-400',
    lime: 'from-lime-600/20 to-lime-500/5 border-lime-500/30 text-lime-400',
    amber: 'from-amber-600/20 to-amber-500/5 border-amber-500/30 text-amber-400',
    rose: 'from-rose-600/20 to-rose-500/5 border-rose-500/30 text-rose-400',
    blue: 'from-blue-600/20 to-blue-500/5 border-blue-500/30 text-blue-400',
    purple: 'from-purple-600/20 to-purple-500/5 border-purple-500/30 text-purple-400',
  }
  const colorClasses = colorMap[color] || colorMap.emerald
  const textColor = color === 'rose' ? 'text-rose-400' : color === 'emerald' ? 'text-emerald-400' : color === 'lime' ? 'text-lime-400' : color === 'amber' ? 'text-amber-400' : color === 'blue' ? 'text-blue-400' : color === 'purple' ? 'text-purple-400' : 'text-foreground'

  return (
    <div className={`glass-card hover-lift p-2.5 sm:p-3 bg-gradient-to-br ${colorClasses} transition-all duration-300 group`}>
      <div className="flex items-start justify-between mb-1 sm:mb-3">
        <div className="flex-1 min-w-0">
          <p className="text-[0.5625rem] sm:text-[0.625rem] font-medium text-muted-foreground uppercase tracking-wider mb-0.5">{label}</p>
          <p className={`text-base sm:text-xl font-bold ${textColor} transition-transform duration-300 group-hover:scale-105 truncate`}>
            {prefix}{suffix ? animatedValue.toFixed(1) : formatCurrency(animatedValue)}{suffix}
          </p>
          {subtext && (
            <p className="text-[0.5625rem] sm:text-[0.625rem] text-muted-foreground/80 mt-0.5 truncate">{subtext}</p>
          )}
        </div>
        <svg className="w-4 h-4 sm:w-5 sm:h-5 opacity-20 group-hover:opacity-30 transition-opacity flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d={iconPath} />
        </svg>
      </div>
    </div>
  )
}

interface EnhancedStatsGridProps {
  creditTotal: number
  totalSpent: number
  monthlyIncome: number
  takeHomePay?: number
  transactionCount: number
  payDay?: number
  userAge?: number
}

function getDaysUntilPayday(payDay: number): number {
  const now = new Date()
  const today = now.getDate()
  const month = now.getMonth()
  const year = now.getFullYear()
  const daysInCurrentMonth = new Date(year, month + 1, 0).getDate()
  const clampedPayDay = Math.min(payDay, daysInCurrentMonth)
  if (today <= clampedPayDay) return clampedPayDay - today
  const daysInNextMonth = new Date(year, month + 2, 0).getDate()
  const nextPayDay = Math.min(payDay, daysInNextMonth)
  return (daysInCurrentMonth - today) + nextPayDay
}

export default function EnhancedStatsGrid({
  creditTotal,
  totalSpent,
  monthlyIncome,
  takeHomePay,
  transactionCount,
  payDay,
  userAge,
}: EnhancedStatsGridProps) {
  // Use take-home pay for savings rate when available, otherwise fall back to gross
  const incomeForSavings = takeHomePay && takeHomePay > 0 ? takeHomePay : monthlyIncome
  const savingsRate = incomeForSavings > 0 ? ((incomeForSavings - totalSpent) / incomeForSavings) * 100 : 0
  const daysUntilPayday = payDay && payDay > 0 ? getDaysUntilPayday(payDay) : null
  const yearsToRetirement = userAge && userAge > 0 ? Math.max(0, 65 - userAge) : null

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2">
      <EnhancedStatCard 
        label="Debt" 
        value={creditTotal} 
        iconPath="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z"
        color="amber"
        subtext="Credit used"
      />
      
      <EnhancedStatCard 
        label="Monthly Spending" 
        value={totalSpent} 
        iconPath="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z"
        color="blue"
        subtext={`${transactionCount} transactions`}
      />
      
      {incomeForSavings > 0 && (
        <EnhancedStatCard 
          label="Savings Rate" 
          value={savingsRate} 
          suffix="%"
          iconPath="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6"
          color={savingsRate > 20 ? 'emerald' : savingsRate > 0 ? 'blue' : 'rose'}
          subtext={takeHomePay ? 'vs take-home' : savingsRate > 0 ? "Keep it up" : "Time to cut back"}
        />
      )}
      
      {takeHomePay && takeHomePay > 0 ? (
        <EnhancedStatCard 
          label="Take-Home Pay" 
          value={takeHomePay} 
          iconPath="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
          color="emerald"
          subtext={`${formatCurrency(monthlyIncome)} gross`}
        />
      ) : monthlyIncome > 0 ? (
        <EnhancedStatCard 
          label="Monthly Income" 
          value={monthlyIncome} 
          iconPath="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
          color="emerald"
          subtext="Gross — set ZIP for taxes"
        />
      ) : null}

      {daysUntilPayday !== null && (
        <EnhancedStatCard
          label="Until Payday"
          value={daysUntilPayday}
          suffix={daysUntilPayday === 1 ? ' day' : ' days'}
          iconPath="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
          color={daysUntilPayday <= 3 ? 'emerald' : daysUntilPayday <= 7 ? 'blue' : 'purple'}
          subtext={daysUntilPayday === 0 ? 'Payday!' : `Pay day: ${payDay}${['st','nd','rd'][((payDay! % 100)-20)%10-1] || 'th'}`}
        />
      )}

      {yearsToRetirement !== null && yearsToRetirement > 0 && (
        <EnhancedStatCard
          label="To Retirement"
          value={yearsToRetirement}
          suffix={yearsToRetirement === 1 ? ' yr' : ' yrs'}
          iconPath="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
          color={yearsToRetirement <= 10 ? 'emerald' : yearsToRetirement <= 20 ? 'blue' : 'amber'}
          subtext={`Age ${userAge} — target 65`}
        />
      )}
    </div>
  )
}
