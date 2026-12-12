'use client'

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

interface DashboardChartsProps {
  analytics: {
    total_spent: number
    total_income: number
    net_flow: number
    category_breakdown: Array<{ name: string; spent: number; count?: number }>
  }
  formatCurrency: (amount: number) => string
}

const COLORS = [
  '#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6',
  '#EC4899', '#06B6D4', '#84CC16', '#F97316', '#6366F1',
]

export default function DashboardCharts({ analytics, formatCurrency }: DashboardChartsProps) {
  const categoryData = (analytics.category_breakdown || [])
    .slice(0, 6)
    .map((category, index) => ({
      name: category.name,
      value: category.spent,
      color: COLORS[index % COLORS.length],
    }))

  const incomeVsExpenses = [
    { name: 'Income', amount: analytics.total_income, fill: '#10B981' },
    { name: 'Expenses', amount: analytics.total_spent, fill: '#EF4444' },
  ]

  return (
    <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-2">
      {categoryData.length > 0 && (
        <div className="glass-card flex h-full flex-col p-4 sm:p-5 animate-fade-in-up">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-foreground/90 sm:text-sm">
            Spending by Category
          </h3>
          <div className="min-h-[13rem] flex-1 sm:min-h-[15rem]">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={categoryData}
                  cx="50%"
                  cy="48%"
                  innerRadius={52}
                  outerRadius={92}
                  paddingAngle={2}
                  dataKey="value"
                >
                  {categoryData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip formatter={(value: number) => formatCurrency(value)} />
                <Legend
                  layout="horizontal"
                  align="center"
                  verticalAlign="bottom"
                  formatter={(value) => <span className="text-[0.625rem] text-muted-foreground sm:text-xs">{value}</span>}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <div className="glass-card flex h-full flex-col p-4 sm:p-5 animate-fade-in-up">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-foreground/90 sm:text-sm">
          Income vs Expenses
        </h3>
        <div className="min-h-[13rem] flex-1 sm:min-h-[15rem]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={incomeVsExpenses} layout="vertical" margin={{ top: 8, right: 12, bottom: 8, left: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#334155" horizontal={false} />
              <XAxis
                type="number"
                tick={{ fontSize: 12, fill: '#94A3B8' }}
                tickFormatter={(value) => `$${(value / 1000).toFixed(0)}k`}
              />
              <YAxis
                type="category"
                dataKey="name"
                tick={{ fontSize: 12, fill: '#94A3B8' }}
                width={80}
              />
              <Tooltip formatter={(value: number) => formatCurrency(value)} />
              <Bar dataKey="amount" radius={[0, 4, 4, 0]} isAnimationActive animationDuration={1000}>
                {incomeVsExpenses.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={entry.fill} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-3 flex flex-wrap justify-center gap-3 text-xs sm:gap-6 sm:text-sm">
          <div className="flex items-center gap-1.5">
            <div className="h-2 w-2 rounded-full bg-emerald-500 sm:h-2.5 sm:w-2.5" />
            <span className="text-muted-foreground">Income: {formatCurrency(analytics.total_income)}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="h-2 w-2 rounded-full bg-rose-500 sm:h-2.5 sm:w-2.5" />
            <span className="text-muted-foreground">Expenses: {formatCurrency(analytics.total_spent)}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className={`font-semibold ${analytics.net_flow >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              Net: {formatCurrency(analytics.net_flow)}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
