import { resetPaperTrading } from '@/lib/trading/service'
import { readJson, tradingResult } from '../http'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const body = await readJson(request)
  return tradingResult(({ sql, userId, services }) => resetPaperTrading(sql, userId, body.confirmationPhrase, services))
}
