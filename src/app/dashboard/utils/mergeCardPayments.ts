/**
 * Groups the two sides of a credit-card payment into one display item.
 *
 * Plaid exposes a payment twice: as a debit on the funding account and as a
 * credit on the card. They have the same amount and date but different names.
 */

export interface DisplayTransaction {
  key: string
  tx: any
  counterpart?: any
  ids: string[]
  categoryNames: string[]
  category: string
  accountLabel: string
  displayName: string
  isCardPayment: boolean
}

const CARD_PAYMENT_NAME = /(?:credit card|card payment|cardmember|visa|mastercard|amex|applecard|gsbank|payment thank|online payment thank|online pymt|payment from checking|payment to card|pymt)/i

function sameDate(a: any, b: any) {
  return String(a.date || '').slice(0, 10) === String(b.date || '').slice(0, 10)
}

function isCardPaymentLeg(tx: any, getCategory: (name: string) => string) {
  const category = getCategory(tx.name || '')
  return category === 'Credit Card Payments' || (category === 'Transfer' && CARD_PAYMENT_NAME.test(tx.name || ''))
}

export function mergeCardPayments(
  transactions: any[],
  getCategory: (name: string) => string,
): DisplayTransaction[] {
  const used = new Set<string>()
  const items: DisplayTransaction[] = []

  for (const tx of transactions) {
    if (used.has(tx.id)) continue

    if (isCardPaymentLeg(tx, getCategory)) {
      const isCredit = tx.account?.type === 'credit'
      const other = transactions.find(candidate =>
        !used.has(candidate.id) &&
        candidate.id !== tx.id &&
        isCardPaymentLeg(candidate, getCategory) &&
        (candidate.account?.type === 'credit') !== isCredit &&
        Math.abs(Number(candidate.amount)) === Math.abs(Number(tx.amount)) &&
        sameDate(candidate, tx),
      )

      if (other) {
        used.add(tx.id)
        used.add(other.id)
        const depositLeg = isCredit ? other : tx
        const creditLeg = isCredit ? tx : other
        items.push({
          key: `${depositLeg.id}:${creditLeg.id}`,
          tx: depositLeg,
          counterpart: creditLeg,
          ids: [depositLeg.id, creditLeg.id],
          categoryNames: [depositLeg.name, creditLeg.name].map(name => String(name || '').toLowerCase()),
          category: 'Credit Card Payments',
          accountLabel: `${depositLeg.account?.name || 'Account'} → ${creditLeg.account?.name || 'Card'}`,
          displayName: 'Credit card payment',
          isCardPayment: true,
        })
        continue
      }

      used.add(tx.id)
      items.push({
        key: tx.id,
        tx,
        ids: [tx.id],
        categoryNames: [String(tx.name || '').toLowerCase()],
        category: getCategory(tx.name || ''),
        accountLabel: tx.account?.name || 'Account',
        displayName: tx.name,
        isCardPayment: true,
      })
      continue
    }

    used.add(tx.id)
    items.push({
      key: tx.id,
      tx,
      ids: [tx.id],
      categoryNames: [String(tx.name || '').toLowerCase()],
      category: getCategory(tx.name || ''),
      accountLabel: tx.account?.name || 'Account',
      displayName: tx.name,
      isCardPayment: false,
    })
  }

  return items
}
