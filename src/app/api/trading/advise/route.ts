import { adviseOnTrading } from '@/lib/trading/service'
import { readJson, tradingResult } from '../http'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const body = await readJson(request)
  const order = body.order && typeof body.order === 'object' ? body.order as Record<string, unknown> : null
  return tradingResult(({ sql, userId, services }) => adviseOnTrading(sql, userId, {
    mode: body.mode,
    kind: body.kind,
    note: body.note,
    order,
  }, services))
}
