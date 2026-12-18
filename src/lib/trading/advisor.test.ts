import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { buildAdviceFacts, normalizeOpenAiBaseUrl, requestAdvice } from './advisor'
import { ADVISORY_DISCLAIMER } from './defaults'

test('advice facts are marked advisory and the client only calls chat completions', async () => {
  const facts = buildAdviceFacts({
    mode: 'paper',
    kind: 'trade',
    portfolio: { cash: '10000' },
    proposedOrder: { symbol: 'BTC-USD', executed: false },
  })
  assert.equal(facts.executed, false)
  assert.equal(facts.disclaimer, ADVISORY_DISCLAIMER)

  let body = ''
  let url = ''
  const fetchImpl: typeof fetch = async (input, init) => {
    url = String(input)
    body = String(init?.body)
    return Response.json({ choices: [{ message: { content: 'Fees dominate this small clip.' } }] })
  }
  const commentary = await requestAdvice({
    baseUrl: 'http://127.0.0.1:11434',
    model: 'qwen4:35b-a3b',
    facts,
    fetchImpl,
  })
  assert.equal(commentary, 'Fees dominate this small clip.')
  assert.equal(url, 'http://127.0.0.1:11434/v1/chat/completions')
  const parsed = JSON.parse(body) as { tools?: unknown; functions?: unknown; messages: Array<{ content: string }> }
  assert.equal(parsed.tools, undefined)
  assert.equal(parsed.functions, undefined)
  assert.match(parsed.messages[0].content, /cannot place/i)
  assert.equal(normalizeOpenAiBaseUrl('http://127.0.0.1:11434/v1/chat/completions'), 'http://127.0.0.1:11434/v1')

  const source = readFileSync(new URL('./advisor.ts', import.meta.url), 'utf8')
  assert.equal(source.includes('submitOrder'), false)
  assert.equal(source.includes('placeTradingOrder'), false)
})
