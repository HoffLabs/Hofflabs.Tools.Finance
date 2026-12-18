import { NextResponse } from 'next/server'
import { getCurrentUserId } from '@/lib/auth/utils'
import { getDb } from '@/lib/db/client'
import { createD1Sql } from '@/lib/trading/d1'
import { isTradingError } from '@/lib/trading/errors'
import { defaultTradingServices, type TradingServices } from '@/lib/trading/service'
import type { Sql } from '@/lib/trading/sql'

export async function tradingResult(
  run: (ctx: { sql: Sql; userId: string; services: TradingServices }) => Promise<unknown>,
) {
  try {
    const userId = await getCurrentUserId()
    if (!userId) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }
    const data = await run({
      sql: createD1Sql(await getDb()),
      userId,
      services: defaultTradingServices(),
    })
    return NextResponse.json({ success: true, data })
  } catch (error) {
    if (isTradingError(error)) {
      return NextResponse.json({ success: false, error: error.message, code: error.code }, { status: error.status })
    }
    console.error('Trading request failed')
    return NextResponse.json({ success: false, error: 'Trading request failed' }, { status: 500 })
  }
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {}
  return body as Record<string, unknown>
}
