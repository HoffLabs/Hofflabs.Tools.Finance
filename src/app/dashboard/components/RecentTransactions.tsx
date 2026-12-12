'use client'

import { useState } from 'react'
import Link from 'next/link'

interface Transaction {
  id: string
  name: string
  amount: number
  date: string
  category: string
  account: {
    name: string
    type: string
  }
}

interface RecentTransactionsProps {
  transactions: Transaction[]
  formatCurrency: (amount: number) => string
  formatDate: (date: string) => string
}

export default function RecentTransactions({
  transactions,
  formatCurrency,
  formatDate,
}: RecentTransactionsProps) {
  const [showAllTransactions, setShowAllTransactions] = useState(false)
  const displayedTransactions = showAllTransactions ? transactions : transactions.slice(0, 8)

  return (
    <div className="glass-card p-6">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xl font-semibold text-foreground">Recent Transactions</h2>
        <Link
          href="/dashboard/transactions"
          className="text-sm text-blue-400 hover:text-blue-800"
        >
          View All
        </Link>
      </div>

      {transactions.length === 0 ? (
        <p className="text-muted-foreground/80">No transactions found for the selected filters.</p>
      ) : (
        <>
          <div className="space-y-3">
            {displayedTransactions.map((transaction) => {
              const displayAmount = Math.abs(Number(transaction.amount))
              const isExpense = transaction.amount > 0
              
              return (
                <div key={transaction.id} className="flex items-center justify-between p-4 bg-foreground/5 rounded-lg hover:bg-muted transition-colors">
                  <div className="flex items-center space-x-3">
                    <div className="w-10 h-10 bg-muted rounded-full flex items-center justify-center">
                      <span className="text-muted-foreground text-sm">
                        {transaction.name.substring(0, 2).toUpperCase()}
                      </span>
                    </div>
                    <div>
                      <p className="font-medium text-foreground">{transaction.name}</p>
                      <p className="text-sm text-muted-foreground/80">
                        {transaction.account.name} • {formatDate(transaction.date)}
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className={`font-semibold ${isExpense ? 'text-rose-400' : 'text-emerald-400'}`}>
                      {isExpense ? '-' : '+'}{formatCurrency(Math.abs(displayAmount))}
                    </p>
                    <p className="text-sm text-muted-foreground/80">{transaction.category}</p>
                  </div>
                </div>
              )
            })}
          </div>
          {transactions.length > 8 && (
            <button
              onClick={() => setShowAllTransactions(!showAllTransactions)}
              className="mt-4 w-full py-2 px-4 border border-border/10 rounded-md text-sm font-medium text-foreground/90 bg-input/10 hover:bg-muted/40 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500"
            >
              {showAllTransactions ? 'Show Less' : `Show More (${transactions.length - 8} more)`}
            </button>
          )}
        </>
      )}
    </div>
  )
}
