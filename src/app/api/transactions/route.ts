import { NextResponse } from 'next/server'
import { getCurrentUserId } from '@/lib/auth/utils'
import { getDb, sqlPlaceholders } from '@/lib/db/client'
import { autoCategorize } from '@/lib/utils/autoCategorizer'
import type { Transaction, BankAccount } from '@/lib/db/types'
import { classifyTransaction } from '@/lib/utils/transactionClassification'

const SORT_ORDER: Record<string, string> = {
  date_desc: 'date DESC, id DESC',
  date_asc: 'date ASC, id ASC',
  amount_desc: 'ABS(amount) DESC, date DESC',
  amount_asc: 'ABS(amount) ASC, date ASC',
  merchant_asc: 'name COLLATE NOCASE ASC, date DESC',
  merchant_desc: 'name COLLATE NOCASE DESC, date DESC',
}

export async function GET(request: Request) {
  try {
    const userId = await getCurrentUserId()

    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      )
    }

    const { searchParams } = new URL(request.url)
    const accountIds = searchParams.getAll('account_id')
    const categories = searchParams.getAll('category')
    const startDate = searchParams.get('start_date')
    const endDate = searchParams.get('end_date')
    const query = searchParams.get('q')?.trim()
    const minAmount = searchParams.get('min_amount')
    const maxAmount = searchParams.get('max_amount')
    const type = searchParams.get('type')
    const sort = searchParams.get('sort') || 'date_desc'
    const limitParam = searchParams.get('limit')
    const offsetParam = searchParams.get('offset')
    const limit = limitParam ? parseInt(limitParam) : 50
    const offset = offsetParam ? parseInt(offsetParam) : 0

    const db = await getDb()

    const userAccounts = await db.prepare(
      'SELECT id, name, mask, type FROM bank_accounts WHERE user_id = ?'
    ).bind(userId).all<BankAccount>()

    const userAccountIds = userAccounts.results.map(account => account.id)
    const accountMap = new Map<string, BankAccount>(userAccounts.results.map(account => [account.id, account]))

    if (userAccountIds.length === 0) {
      return NextResponse.json({
        success: true,
        data: { transactions: [], count: 0, total: 0, offset, limit, hasMore: false },
      }, { status: 200 })
    }

    const filterAccountIds = accountIds.length > 0 ? accountIds : userAccountIds
    const conditions: string[] = [`account_id IN (${sqlPlaceholders(filterAccountIds.length)})`]
    const params: Array<string | number> = [...filterAccountIds]

    if (startDate) {
      conditions.push('date >= ?')
      params.push(startDate)
    }
    if (endDate) {
      conditions.push('date <= ?')
      params.push(endDate)
    }
    if (query) {
      conditions.push('name LIKE ?')
      params.push(`%${query}%`)
    }
    if (minAmount) {
      conditions.push('ABS(amount) >= ?')
      params.push(Number(minAmount))
    }
    if (maxAmount) {
      conditions.push('ABS(amount) <= ?')
      params.push(Number(maxAmount))
    }

    const where = conditions.join(' AND ')
    const orderBy = SORT_ORDER[sort] || SORT_ORDER.date_desc

    let rows: Transaction[]
    let totalCount: number

    if (categories.length > 0 || type === 'spending' || type === 'income' || type === 'transfers' || type === 'refunds') {
      const allRows = await db.prepare(
        `SELECT * FROM transactions WHERE ${where} ORDER BY ${orderBy}`
      ).bind(...params).all<Transaction>()

      const overrides = await db.prepare(
        'SELECT merchant_name, category FROM merchant_categories WHERE user_id = ?'
      ).bind(userId).all<{ merchant_name: string; category: string }>()

      const overrideMap = new Map<string, string>(
        overrides.results.map(override => [override.merchant_name, override.category]),
      )
      const categorySet = new Set(categories)
      const filtered = allRows.results.filter(transaction => {
        const category = autoCategorize(transaction.name || 'Unknown', overrideMap)
        if (categorySet.size > 0 && !categorySet.has(category)) return false
        if (type === 'spending' || type === 'income' || type === 'transfers' || type === 'refunds') {
          const accountType = accountMap.get(transaction.account_id)?.type
          const kind = classifyTransaction(Number(transaction.amount), category, accountType)
          if (type === 'spending' && kind !== 'expense') return false
          if (type === 'income' && kind !== 'income') return false
          if (type === 'transfers' && kind !== 'transfer') return false
          if (type === 'refunds' && kind !== 'refund') return false
        }
        return true
      })

      totalCount = filtered.length
      rows = filtered.slice(offset, offset + limit)
    } else {
      const countResult = await db.prepare(
        `SELECT COUNT(*) as count FROM transactions WHERE ${where}`
      ).bind(...params).first<{ count: number }>()
      totalCount = countResult?.count || 0

      const transactions = await db.prepare(
        `SELECT * FROM transactions WHERE ${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`
      ).bind(...params, limit, offset).all<Transaction>()
      rows = transactions.results
    }

    const transformedTransactions = rows.map(transaction => {
      const account = accountMap.get(transaction.account_id)
      return {
        id: transaction.id,
        account_id: transaction.account_id,
        plaid_transaction_id: transaction.plaid_transaction_id,
        name: transaction.name,
        amount: transaction.amount,
        currency: transaction.currency,
        category: transaction.category,
        date: transaction.date,
        pending: !!transaction.pending,
        created_at: transaction.created_at,
        updated_at: transaction.updated_at,
        account: account ? {
          id: account.id,
          name: account.name,
          mask: account.mask,
          type: account.type,
        } : null,
      }
    })

    return NextResponse.json(
      {
        success: true,
        data: {
          transactions: transformedTransactions,
          count: transformedTransactions.length,
          total: totalCount,
          offset,
          limit,
          hasMore: offset + transformedTransactions.length < totalCount,
        },
      },
      { status: 200 }
    )

  } catch (error) {
    console.error('Error getting transactions:', error)
    return NextResponse.json(
      { success: false, error: 'Failed to get transactions' },
      { status: 500 }
    )
  }
}
