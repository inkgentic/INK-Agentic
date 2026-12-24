import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setup } from './helpers.mjs'
import { openDesk } from '../agent/desk.mjs'
import { COINS } from '../scripts/fork.mjs'
let t, dir, d, base
before(async () => { dir = mkdtempSync(join(tmpdir(), 'inkgentic-desk-')); t = await setup(8619); d = await openDesk({ port: 0, env: { INKGENTIC_HOME: dir, INKGENTIC_RPC: t.url }, log: () => {} }); base = new URL(d.url).origin })
after(() => { d?.close(); t.stop(); rmSync(dir, { recursive: true, force: true }) })
const call = async (what, body, token = d.token) => { const r = await fetch(`${base}/api/${what}`, { method: body ? 'POST' : 'GET', headers: { 'x-desk-token': token }, body: body && JSON.stringify(body) }); return { status: r.status, data: await r.json() } }
const until = async (f) => { for (let i = 0; i < 120; i++) { const s = (await call('state')).data; if (f(s)) return s; await new Promise((r) => setTimeout(r, 250)) } throw new Error('waited too long') }
test('only the page with the token gets in, and only under this computer’s own name', async () => {
  assert.equal((await call('state', null, '')).status, 403); assert.equal((await call('start', { mode: 'send' }, 'x'.repeat(48))).status, 403)
  const status = await new Promise((ok) => request(`${base}/api/state`, { headers: { host: 'evil.example', 'x-desk-token': d.token } }, (r) => { r.resume(); ok(r.statusCode) }).end()); assert.equal(status, 403)
  const page = await fetch(base); assert.equal(page.status, 200); assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/); assert.ok(!(await page.text()).includes(d.token))
  assert.equal((await call('constructor', {})).status, 404)
})
test('make a practice pen, plan, approve a trade, sell by hand', async () => {
  assert.match((await call('start', { mode: 'send' })).data.error, /plan first|practice pen/)
  assert.equal((await call('practice', { name: 'main', coins: [COINS.HKT[0]], eth: '1', perBuy: '0.02', perDay: '0.05', maxLoss: '0.1' })).status, 200)
  assert.match((await call('plan', { plan: { coins: [] } })).data.error, /coins/)
  assert.equal((await call('plan', { plan: { coins: [{ coin: 'HKT', buyEth: '0.01', every: '1d' }] } })).status, 200)
  await call('start', { mode: 'ask' }); const first = await until((x) => x.waiting.length === 1); await call('answer', { id: first.waiting[0].id, yes: false }); assert.match((await call('state')).data.notes[0].text, /not ask for this again/); assert.equal((await call('state')).data.status.trades, 0)
  await call('start', { mode: 'ask' }); const s = await until((x) => x.waiting.length === 1); assert.equal(s.status.trades, 0); assert.equal(s.waiting[0].symbol, 'HKT')
  const yes = await call('answer', { id: s.waiting[0].id, yes: true }); assert.equal(yes.status, 200, yes.data.error); assert.equal((await call('answer', { id: s.waiting[0].id, yes: true })).status, 400, 'one yes, one trade')
  const after = await until((x) => x.status.trades === 1); assert.equal(after.startEth, '1'); assert.equal(after.running.mode, 'ask'); await call('stop', {})
  const dry = await call('trade', { side: 'sell', coin: 'HKT', amount: 'all', reason: 'out' }); assert.equal(dry.data.sent, false, dry.data.error); assert.equal((await call('trade', { side: 'sell', coin: 'HKT', amount: 'all', reason: 'out', send: true })).data.sent, true)
  const end = (await call('state')).data; assert.equal(end.status.trades, 2); assert.equal(end.running, null); assert.equal(end.ledger[0].reason, 'out')
})
