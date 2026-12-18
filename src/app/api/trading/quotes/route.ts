import { presentQuote } from '@/lib/trading/present'
import { tradingResult } from '../http'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const symbol = new URL(request.url).searchParams.get('symbol') ?? ''
  return tradingResult(async ({ services }) => presentQuote(await services.fetchQuote(symbol)))
}
