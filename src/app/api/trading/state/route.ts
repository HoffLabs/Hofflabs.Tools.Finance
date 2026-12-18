import { tradingResult } from '../http'
import { getTradingState } from '@/lib/trading/service'

export const dynamic = 'force-dynamic'

export async function GET() {
  return tradingResult(({ sql, userId, services }) => getTradingState(sql, userId, services))
}
