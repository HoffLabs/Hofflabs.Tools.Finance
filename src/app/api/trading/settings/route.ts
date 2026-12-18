import { updateTradingSettings } from '@/lib/trading/service'
import { readJson, tradingResult } from '../http'

export const dynamic = 'force-dynamic'

export async function PUT(request: Request) {
  const body = await readJson(request)
  return tradingResult(({ sql, userId, services }) => updateTradingSettings(sql, userId, body, services))
}
