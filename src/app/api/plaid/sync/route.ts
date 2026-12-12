import { NextResponse } from 'next/server'
import { getCurrentUserId } from '@/lib/auth/utils'
import { getAccounts, getTransactions, getAllTransactionsSync, refreshTransactions } from '@/lib/plaid/client'
import { getDb, generateId, now } from '@/lib/db/client'
import { decryptData } from '@/lib/crypto/encryption'
import type { BankAccount, Transaction } from '@/lib/db/types'

export async function POST() {
  try {
    const userId = await getCurrentUserId()

    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      )
    }

    const masterKey = process.env.MASTER_ENCRYPTION_KEY
    if (!masterKey) {
      throw new Error('Master encryption key not configured')
    }

    const db = await getDb()

    const bankAccounts = await db.prepare(
      'SELECT * FROM bank_accounts WHERE user_id = ?'
    ).bind(userId).all<BankAccount>()

    if (bankAccounts.results.length === 0) {
      return NextResponse.json(
        { success: true, message: 'No accounts to sync' },
        { status: 200 }
      )
    }

    const accountsByItem = new Map<string, BankAccount[]>()
    for (const account of bankAccounts.results) {
      const itemAccounts = accountsByItem.get(account.plaid_item_id) || []
      itemAccounts.push(account)
      accountsByItem.set(account.plaid_item_id, itemAccounts)
    }

    const syncStats = {
      totalAccounts: bankAccounts.results.length,
      accountsSynced: 0,
      totalTransactions: 0,
      newTransactions: 0,
    }

    for (const itemAccounts of Array.from(accountsByItem.values())) {
      const firstAccount = itemAccounts[0]
      const accessToken = await decryptData(firstAccount.plaid_access_token, masterKey)

      const plaidAccounts = await getAccounts(accessToken)
      const plaidAccountById = new Map<string, any>(
        plaidAccounts.map((account: any) => [account.account_id, account]),
      )
      const localAccountIdByPlaidId = new Map<string, string>(
        itemAccounts.map(account => [account.plaid_account_id, account.id]),
      )

      for (const account of itemAccounts) {
        const plaidAccount = plaidAccountById.get(account.plaid_account_id)
        if (!plaidAccount) continue

        await db.prepare(
          `UPDATE bank_accounts SET name = ?, type = ?, subtype = ?, mask = ?, balance = ?, available_balance = ?, currency = ?, updated_at = ? WHERE id = ?`
        ).bind(
          plaidAccount.name,
          plaidAccount.type,
          plaidAccount.subtype,
          plaidAccount.mask,
          plaidAccount.balances?.current ?? account.balance,
          plaidAccount.balances?.available ?? account.available_balance,
          plaidAccount.balances?.iso_currency_code ?? account.currency ?? 'USD',
          now(),
          account.id,
        ).run()
      }

      const cursor = itemAccounts.find(account => account.sync_cursor)?.sync_cursor || undefined
      const needsInitialSync = itemAccounts.some(account => !account.initial_sync_complete)

      let syncResult: Awaited<ReturnType<typeof getAllTransactionsSync>>
      if (needsInitialSync) {
        try {
          await refreshTransactions(accessToken)
        } catch (refreshError) {
          console.log(`Note: Historical refresh may not be available yet: ${refreshError}`)
        }

        syncResult = await getAllTransactionsSync(accessToken, cursor, 50000)

        const oldestDate = syncResult.transactions.length > 0
          ? syncResult.transactions.reduce((oldest: string, transaction: any) =>
              transaction.date < oldest ? transaction.date : oldest,
              syncResult.transactions[0].date,
            )
          : new Date().toISOString().slice(0, 10)

        const eightYearsAgo = new Date()
        eightYearsAgo.setFullYear(eightYearsAgo.getFullYear() - 8)

        if (oldestDate > eightYearsAgo.toISOString().slice(0, 10)) {
          try {
            const historicalTransactions = await getTransactions(
              accessToken,
              eightYearsAgo.toISOString().slice(0, 10),
              oldestDate,
              { maxTransactions: 50000 },
            )
            syncResult.transactions = [...syncResult.transactions, ...historicalTransactions]
          } catch (historicalError) {
            console.log(`Could not fetch extended historical data: ${historicalError}`)
          }
        }
      } else {
        syncResult = await getAllTransactionsSync(accessToken, cursor, 5000)
      }

      let newTransactionsCount = 0

      const upsertTransaction = async (transaction: any, localAccountId: string) => {
        const existing = await db.prepare(
          'SELECT id FROM transactions WHERE plaid_transaction_id = ?'
        ).bind(transaction.transaction_id).first<Transaction>()

        const category = transaction.category ? transaction.category.join(', ') : 'Uncategorized'

        if (existing) {
          await db.prepare(
            `UPDATE transactions SET account_id = ?, name = ?, amount = ?, currency = ?, category = ?, date = ?, pending = ?, updated_at = ? WHERE id = ?`
          ).bind(
            localAccountId,
            transaction.name,
            transaction.amount,
            transaction.iso_currency_code || 'USD',
            category,
            transaction.date,
            transaction.pending ? 1 : 0,
            now(),
            existing.id,
          ).run()
          return
        }

        const timestamp = now()
        await db.prepare(
          `INSERT INTO transactions (id, account_id, plaid_transaction_id, name, amount, currency, category, date, pending, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          generateId(),
          localAccountId,
          transaction.transaction_id,
          transaction.name,
          transaction.amount,
          transaction.iso_currency_code || 'USD',
          category,
          transaction.date,
          transaction.pending ? 1 : 0,
          timestamp,
          timestamp,
        ).run()
        newTransactionsCount++
      }

      for (const transaction of syncResult.transactions) {
        const localAccountId = localAccountIdByPlaidId.get(transaction.account_id)
        if (!localAccountId) {
          console.warn(`No local account for Plaid account ${transaction.account_id}; skipping ${transaction.transaction_id}`)
          continue
        }
        await upsertTransaction(transaction, localAccountId)
      }

      for (const transaction of syncResult.modified) {
        const localAccountId = localAccountIdByPlaidId.get(transaction.account_id)
        if (localAccountId) await upsertTransaction(transaction, localAccountId)
      }

      for (const transaction of syncResult.removed) {
        await db.prepare(
          'DELETE FROM transactions WHERE plaid_transaction_id = ?'
        ).bind(transaction.transaction_id).run()
      }

      for (const account of itemAccounts) {
        const stats = await db.prepare(
          'SELECT COUNT(*) as count, MIN(date) as earliest FROM transactions WHERE account_id = ?'
        ).bind(account.id).first<{ count: number; earliest: string | null }>()

        await db.prepare(
          `UPDATE bank_accounts SET last_transaction_sync = ?, initial_sync_complete = 1, earliest_transaction = ?, total_transactions = ?, sync_cursor = ?, updated_at = ? WHERE id = ?`
        ).bind(
          now(),
          stats?.earliest || account.earliest_transaction,
          stats?.count || 0,
          syncResult.cursor || null,
          now(),
          account.id,
        ).run()

        syncStats.accountsSynced++
      }

      syncStats.totalTransactions += syncResult.transactions.length
      syncStats.newTransactions += newTransactionsCount
    }

    return NextResponse.json(
      { success: true, message: 'Sync completed successfully', data: syncStats },
      { status: 200 }
    )

  } catch (error) {
    console.error('Sync error:', error)
    return NextResponse.json(
      { success: false, error: 'Sync failed' },
      { status: 500 }
    )
  }
}
