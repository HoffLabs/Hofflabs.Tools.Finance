export const formatCurrency = (amount: number): string => {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(amount)
}

export const formatDate = (dateString: string): string => {
  return new Date(dateString).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

/**
 * Convert a dollar amount into hours/minutes of life worked.
 * Uses take-home pay and the configured work week, with 52/12 weeks per month.
 */
export function getTimeCost(
  amount: number,
  monthlyTakeHome: number,
  hoursPerWeek = 40,
): { hours: number; minutes: number; label: string } {
  if (monthlyTakeHome <= 0 || hoursPerWeek <= 0) return { hours: 0, minutes: 0, label: '??' }
  if (amount === 0) return { hours: 0, minutes: 0, label: '0m of your life' }

  const monthlyHours = hoursPerWeek * (52 / 12)
  const hourlyRate = monthlyTakeHome / monthlyHours
  const totalMinutes = Math.round((Math.abs(amount) / hourlyRate) * 60)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60

  if (totalMinutes === 0) return { hours: 0, minutes: 0, label: '<1m of your life' }
  if (hours === 0) return { hours: 0, minutes, label: `${minutes}m of your life` }
  if (hours >= 24) {
    const days = Math.floor(hours / 8) // 8-hour work days
    return { hours, minutes, label: `${days} work day${days !== 1 ? 's' : ''} of your life` }
  }
  return { hours, minutes, label: `${hours}h ${minutes}m of your life` }
}
