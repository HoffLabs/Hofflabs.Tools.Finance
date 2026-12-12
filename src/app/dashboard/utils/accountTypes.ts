export type AccountTypeOverride =
  | 'checking'
  | 'savings'
  | 'credit'
  | 'loan'
  | 'investment'
  | 'other'

export interface AccountTypeOption {
  value: AccountTypeOverride
  label: string
  type: string
  subtype: string
}

export const ACCOUNT_TYPE_OPTIONS: AccountTypeOption[] = [
  { value: 'checking', label: 'Checking', type: 'depository', subtype: 'checking' },
  { value: 'savings', label: 'Savings', type: 'depository', subtype: 'savings' },
  { value: 'credit', label: 'Credit card', type: 'credit', subtype: 'credit card' },
  { value: 'loan', label: 'Loan', type: 'loan', subtype: 'loan' },
  { value: 'investment', label: 'Investment / brokerage', type: 'investment', subtype: 'brokerage' },
  { value: 'other', label: 'Other', type: 'other', subtype: 'other' },
]

export function accountTypeOption(account: { type: string; subtype?: string }): AccountTypeOverride {
  if (account.type === 'depository' && account.subtype === 'checking') return 'checking'
  if (account.type === 'depository' && account.subtype === 'savings') return 'savings'
  if (account.type === 'credit') return 'credit'
  if (account.type === 'loan') return 'loan'
  if (account.type === 'investment') return 'investment'
  return 'other'
}

export function applyAccountTypeOverride<T extends { type: string; subtype?: string }>(
  account: T,
  override?: string | null,
): T {
  if (!override) return account
  const option = ACCOUNT_TYPE_OPTIONS.find(o => o.value === override)
  if (!option) return account
  return { ...account, type: option.type, subtype: option.subtype }
}
