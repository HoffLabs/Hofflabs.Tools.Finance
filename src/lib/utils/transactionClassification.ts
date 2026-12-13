/**
 * Shared transaction classification.
 *
 * Plaid's amount sign is per-account: a positive amount is money leaving the
 * account and a negative amount is money entering it. Credit-card payments and
 * account-to-account transfers show up twice (once on each side), so they must
 * never be counted as income or spending.
 */

export const NON_SPENDING_CATEGORIES = [
  'Credit Card Payments',
  'Transfer',
  'Loan Payment',
] as const

export type TransactionKind = 'expense' | 'income' | 'transfer' | 'refund'

export function isNonSpendingCategory(category: string): boolean {
  return (NON_SPENDING_CATEGORIES as readonly string[]).includes(category)
}

export function classifyTransaction(
  amount: number,
  category: string,
  accountType?: string,
): TransactionKind {
  if (isNonSpendingCategory(category)) return 'transfer'
  if (category === 'Income') return 'income'
  // A credit-card credit that is not a payment is a refund/reward. It reduces
  // spending; it is not income.
  if (accountType === 'credit' && amount < 0) return 'refund'
  if (amount > 0) return 'expense'
  if (amount < 0) return 'income'
  return 'transfer'
}
