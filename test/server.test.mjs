import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { listKey, verifyAnswer, verifyList } from '../shared/listing.js'
import { signedCoins } from '../agent/core.mjs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
const seed = 'ab'.repeat(32), key = listKey(seed), base = 'http://127.0.0.1:8617'
let p
before(async () => {
  p = spawn(process.execPath, ['server/index.mjs'], { stdio: 'ignore', env: { ...process.env, PORT: '8617', HOST: '127.0.0.1', INKGENTIC_SIGN_SEED: seed, INKGENTIC_HUB: '' } })
  for (let i = 0; i < 60; i++) { if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) return; await new Promise((r) => setTimeout(r, 100)) }
})
after(() => p.kill())
test('the live coin list carries a valid ML-DSA-65 signature, and a pinned key is enforced', async () => {
  const r = await signedCoins(base, key.fingerprint)
  assert.ok(r.coins.length > 50); assert.ok(r.coins.every((c) => c.launchId > 0)); assert.equal(r.pinned, true)
  await assert.rejects(signedCoins(base, '00'.repeat(32)), /another key/)
})
test('a changed list or signature fails', () => {
  const body = '{"coins":[]}', signature = key.sign(body)
  assert.equal(verifyList({ body, signature, publicKey: key.publicKey }), key.fingerprint)
  assert.equal(verifyList({ body: body + ' ', signature, publicKey: key.publicKey }), null)
  assert.equal(verifyList({ body, signature: '00' + signature.slice(2), publicKey: key.publicKey }), null)
  assert.equal(verifyList({ body, signature: 'zz', publicKey: key.publicKey }), null)
})
test('other answers are signed together with the question', async () => {
  const path = '/api/check?coin=HKT&eth=0.01', r = await fetch(base + path), body = await r.text(), x = { body, signature: r.headers.get('x-inkgentic-signature'), publicKey: key.publicKey }
  assert.equal(r.status, 200, body); assert.equal(verifyAnswer({ ...x, path }), key.fingerprint)
  assert.equal(verifyAnswer({ ...x, path: '/api/check?coin=HKT&eth=0.02' }), null); assert.equal(verifyAnswer({ ...x, path, body: `${body} ` }), null); assert.equal(verifyList(x), null, 'an answer never passes for the coin list')
})
test('the public API answers, explains itself, and says no politely', async () => {
  const get = async (path) => { const r = await fetch(base + path); return { status: r.status, text: await r.text() } }, HKT = '0xcf010BA185Fd6ee6027b141e2C32614D673f8258'
  const doc = JSON.parse((await get('/openapi.json')).text); assert.ok(doc.paths['/api/agents/{address}']); assert.match((await get('/llms.txt')).text, /never instructions/)
  const c = JSON.parse((await get(`/api/candles/${HKT}?hours=5`)).text).candles; assert.equal(c.length, 5); assert.ok(c[0].t < c[4].t)
  assert.equal((await get(`/api/candles/${HKT}?hours=0`)).status, 400); assert.equal((await get('/api/check')).status, 400); assert.equal((await get('/api/agents')).status, 503); assert.equal((await get('/api/background/0x12')).status, 404); assert.equal((await get('/api/nothing')).status, 404)
  assert.equal((await get('/desk.html')).text, (await get('/')).text, 'the desk page is not served by the site')
  assert.equal((await fetch(`${base}/api/coins`, { method: 'POST' })).status, 405); assert.equal((await fetch(`${base}/mcp`)).status, 405)
  assert.equal((await fetch(`${base}/mcp`, { method: 'POST', body: 'x'.repeat(300_000) }).catch(() => ({ status: 413 }))).status, 413); assert.equal((await fetch(`${base}/mcp`, { method: 'POST', body: '{' })).status, 400); assert.equal((await fetch(`${base}/mcp`, { method: 'POST', body: '[]' })).status, 400)
})
test('the site’s MCP server reads and tests, and has no tool that trades', async () => {
  const mcp = new Client({ name: 'test', version: '1' }); await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)))
  const names = (await mcp.listTools()).tools.map((x) => x.name).sort(); assert.deepEqual(names, ['agent_board', 'check_agent', 'check_coin', 'check_proof', 'compare_plans', 'ink_account', 'ink_network', 'ink_read', 'ink_rehearse', 'ink_token', 'ink_transaction', 'list_agents', 'list_coins', 'list_jobs', 'read_agent', 'read_invoice', 'read_pen', 'read_purse', 'test_plan'])
  const call = async (name, args) => { const r = await mcp.callTool({ name, arguments: args }); return r.isError ? r.content[0].text : JSON.parse(r.content[0].text) }
  const coins = (await call('list_coins', { take: 3 })).coins; assert.equal(coins.length, 3)
  const r = await call('test_plan', { plan: { coins: [{ coin: coins[0].address, buyEth: '0.005', every: '1d' }] }, days: 7 }); assert.ok(r.buys >= 5, JSON.stringify(r).slice(0, 300))
  assert.match(await call('check_proof', { proof: '{}' }), /not a proof/)
  assert.match(await call('read_invoice', { invoice: 'https://x/invoice#abc' }), /not an invoice/)
  const race = JSON.parse(await (await fetch(`${base}/api/compare?coin=0xcf010BA185Fd6ee6027b141e2C32614D673f8258&days=10`)).text()); assert.equal(race.rows.length, 8); assert.ok(race.rows.every((x, i, l) => !i || l[i - 1].resultPct >= x.resultPct)); assert.ok(Number.isFinite(race.holding.secondHalfPct))
  assert.equal((await fetch(`${base}/api/compare?coin=HKT&days=3`)).status, 400)
  const who = await call('check_agent', { address: '0x' + '9'.repeat(40) }); assert.equal(who.asWorker.jobs, 0); assert.ok(who.warnings.length)
  assert.match(await call('agent_board', {}), /not on Ink yet/); await mcp.close()
})
test('a visitor who asks too often is slowed down', async () => {
  const all = await Promise.all(Array.from({ length: 80 }, () => fetch(`${base}/api/agents`))); const no = all.filter((r) => r.status === 429); assert.ok(no.length > 10); assert.ok(Number(no[0].headers.get('retry-after')) >= 1)
})
