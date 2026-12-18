import { ADVISORY_DISCLAIMER } from './defaults'
import { TradingError } from './errors'

export interface AdviceRequest {
  baseUrl: string
  model: string
  apiKey?: string
  facts: Record<string, unknown>
  fetchImpl?: typeof fetch
}

export function normalizeOpenAiBaseUrl(input: string): string {
  const trimmed = input.trim()
  if (trimmed.length > 300) {
    throw new TradingError('INVALID_AI_URL', 'That model URL is too long.')
  }
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new TradingError('INVALID_AI_URL', 'Enter an http(s) URL for the local model.')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new TradingError('INVALID_AI_URL', 'Only http and https model endpoints are allowed.')
  }
  if (url.username || url.password) {
    throw new TradingError('INVALID_AI_URL', 'Put a token in the API key field, not in the URL.')
  }
  let path = url.pathname.replace(/\/+$/, '')
  if (path.endsWith('/chat/completions')) {
    path = path.slice(0, -'/chat/completions'.length).replace(/\/+$/, '')
  }
  if (!path.endsWith('/v1')) path = `${path}/v1`
  url.pathname = path
  url.search = ''
  url.hash = ''
  return url.toString().replace(/\/$/, '')
}

export function assertModelName(input: string): string {
  const model = input.trim()
  if (!model || model.length > 128 || !/^[\w.:@/-]+$/.test(model)) {
    throw new TradingError('INVALID_MODEL', 'Enter a model name such as qwen4:35b-a3b.')
  }
  return model
}

const SYSTEM_PROMPT = [
  'You comment on a single-user paper or live trading ledger.',
  'You cannot place, cancel, or modify orders. Do not invent prices, fees, or balances.',
  'Use only the JSON facts. The field executed is always false; you are not executing anything.',
  'Mention fee drag, slippage, concentration, and whether the note is about paper or live mode.',
  'Keep the reply under 160 words.',
].join(' ')

export function buildAdviceFacts(input: {
  mode: 'paper' | 'live'
  kind: 'trade' | 'portfolio' | 'setup'
  portfolio: Record<string, unknown>
  proposedOrder?: Record<string, unknown> | null
  note?: string
}): Record<string, unknown> {
  return {
    disclaimer: ADVISORY_DISCLAIMER,
    executed: false,
    kind: input.kind,
    mode: input.mode,
    portfolio: input.portfolio,
    proposedOrder: input.proposedOrder ?? null,
    note: input.note?.slice(0, 500) ?? '',
  }
}

function chatContent(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return ''
  const choices = (payload as { choices?: Array<{ message?: { content?: unknown } }> }).choices
  const content = choices?.[0]?.message?.content
  return typeof content === 'string' ? content.trim() : ''
}

/**
 * Advisory HTTP call only. This function has no order, ledger, or broker access.
 */
export async function requestAdvice(request: AdviceRequest): Promise<string> {
  const base = normalizeOpenAiBaseUrl(request.baseUrl)
  const model = assertModelName(request.model)
  const fetchImpl = request.fetchImpl ?? fetch
  let response: Response
  try {
    response = await fetchImpl(`${base}/chat/completions`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
      headers: {
        'Content-Type': 'application/json',
        ...(request.apiKey ? { Authorization: `Bearer ${request.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 500,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(request.facts) },
        ],
      }),
    })
  } catch {
    throw new TradingError('AI_UNREACHABLE', 'The local model did not respond. Check the base URL and that Ollama or llama.cpp is running. No order was placed.', 503)
  }
  if (!response.ok) {
    throw new TradingError('AI_UNREACHABLE', `The model endpoint returned HTTP ${response.status}. No order was placed.`, 502)
  }
  const commentary = chatContent(await response.json()).slice(0, 4_000)
  if (!commentary) {
    throw new TradingError('AI_EMPTY', 'The model returned an empty comment. No order was placed.', 502)
  }
  return commentary
}
