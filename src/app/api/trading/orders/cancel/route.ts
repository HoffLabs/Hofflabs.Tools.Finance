import { cancelTradingOrder } from '@/lib/trading/service'
import { readJson, tradingResult } from '../../http'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const body = await readJson(request)
  return tradingResult(({ sql, userId, services }) => cancelTradingOrder(sql, userId, body, services))
}
