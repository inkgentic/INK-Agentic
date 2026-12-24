import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { MODEL, aiTrader, cut } from '../agent/ai.mjs'
// a stand-in for the Claude API on this computer, so the test costs nothing and needs no key
let server, base, reply, got
before(async () => { server = createServer(async (req, res) => { let b = ''; for await (const p of req) b += p; got = { url: req.url, headers: req.headers, body: JSON.parse(b) }; res.writeHead(reply.status ?? 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(reply.body)) }); await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}` })
after(() => { server.close(); server.closeAllConnections() })
const say = (answer, stop_reason = 'end_turn') => { reply = { body: { id: 'msg_1', type: 'message', role: 'assistant', model: MODEL, content: answer === null ? [] : [{ type: 'text', text: typeof answer === 'string' ? answer : JSON.stringify(answer) }], stop_reason, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 } } } }
const facts = { goal: 'Buy dips, never chase.', status: { ethInPen: '1' }, coins: [], ledger: [] }, ask = () => aiTrader({ env: { ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_BASE_URL: base } })(facts)
test('sends the owner’s rules and gets checked trades back', async () => {
  const t = { side: 'buy', coin: '0xa', amount: '0.01', reason: 'é'.repeat(200) }
  say({ thinking_for_owner: 'Quiet market.', trades: [t, t, t, t] })
  const r = await ask()
  assert.equal(got.body.model, 'claude-opus-5-6'); assert.equal(got.body.fallbacks, 'default'); assert.equal(got.body.output_config.format.type, 'json_schema'); assert.equal(got.body.thinking, undefined); assert.match(got.body.messages[0].content, /Buy dips, never chase/)
  assert.equal(r.trades.length, 3); assert.equal(Buffer.byteLength(r.trades[0].reason), 160); assert.deepEqual(r.tokens, { in: 10, out: 5 })
})
test('a refusal, broken JSON, a failed schema or a bad key never becomes a trade', async () => {
  say(null, 'refusal'); await assert.rejects(ask(), /no usable answer \(refusal\)/)
  say('{"trades":[{"side":"bu', 'max_tokens'); await assert.rejects(ask(), /Nothing was traded/)
  say({ thinking_for_owner: 'x', trades: [{ side: 'withdraw', coin: 'x', amount: '1', reason: 'x' }] }); await assert.rejects(ask(), /Nothing was traded/)
  say(null, 'schema_enforcement_failed'); await assert.rejects(ask(), /schema_enforcement_failed/)
  reply = { status: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } }; await assert.rejects(ask(), /no working sign-in/)
})
test('reasons fit the contract’s 160 bytes', () => { assert.equal(cut('  ok '), 'ok'); assert.equal(cut(''), 'No reason given'); assert.ok(Buffer.byteLength(cut('🖋'.repeat(99))) <= 160) })
