import { redirect } from 'next/navigation'
import { getCurrentUserId } from '@/lib/auth/utils'
import TradingClient from './TradingClient'

export default async function TradingPage() {
  const userId = await getCurrentUserId()
  if (!userId) redirect('/auth/login')
  return <TradingClient />
}
