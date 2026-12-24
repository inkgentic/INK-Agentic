// Practice pens, the plan runner, alarms, the board and the source check, against a private copy of Ink.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { formatEther } from 'viem'
import { setup, eth } from './helpers.mjs'
import { COINS, account } from '../scripts/fork.mjs'
import { connect } from '../agent/core.mjs'
import { newPractice } from '../agent/practice.mjs'
import { readPlan, runner } from '../agent/plan.mjs'
import { channels, watcher } from '../agent/watch.mjs'
import { alertKey, verifyAlert } from '../shared/listing.js'
import { ranked, record } from '../shared/record.js'
import { board } from '../server/board.mjs'
import { verify } from '../scripts/verify.mjs'
const KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' // anvil's public test account 1
let t, dir, env, lead, mine
const coin = async (n) => ({ address: COINS[n][0], factory: COINS[n][1], launchId: (await t.snap(lead)).coins.find((c) => c.coin === COINS[n][0]).launchId, symbol: n })
before(async () => { dir = mkdtempSync(join(tmpdir(), 'inkgentic-tools-')); t = await setup(8618); env = { INKGENTIC_HOME: dir, INKGENTIC_RPC: t.url }; lead = await t.open({}, ['HKT', 'INKU'], eth('1')); mine = await t.open({}, ['HKT', 'INKU'], eth('1')) })
after(() => { t.stop(); rmSync(dir, { recursive: true, force: true }) })

test('a practice pen keeps the same limits and books as the contract', async () => {
  const pen = await t.open({}, ['HKT'], eth('1')), real = connect({ ...env, INKGENTIC_PEN: pen, INKGENTIC_KEY: KEY })
  newPractice({ coins: [await coin('HKT')], eth: '1', perBuy: '0.02', perDay: '0.05', maxLoss: '0.01', maxSaleLossPct: 30 }, env)
  const play = connect({ ...env, INKGENTIC_PEN: 'practice' })
  for (const [side, amount] of [['buy', '0.02'], ['buy', '0.01'], ['sell', '50%'], ['sell', 'all']]) {
    await t.test.mine({ blocks: 1 }); const p = await play.trade(side, { coin: 'HKT', amount, reason: 'same trade', dryRun: false }); assert.equal(p.sent, true)
    await real.trade(side, { coin: 'HKT', amount, reason: 'same trade', dryRun: false })
  }
  const [a, b] = await Promise.all([play.status(), real.status()])
  assert.equal(a.leftTodayEth, b.leftTodayEth); assert.equal(a.trades, 4); assert.equal(a.holdings[0].held, '0'); assert.equal(a.holdings[0].paidEth, '0')
  assert.ok(Math.abs(a.ethInPen - b.ethInPen) < 0.0005, `${a.ethInPen} and ${b.ethInPen}`)
  const no = (side, o, re) => assert.rejects(play.trade(side, { coin: 'HKT', reason: 'x', dryRun: false, ...o }), re)
  await no('buy', { amount: '0.021' }, /one buy/); await play.trade('buy', { coin: 'HKT', amount: '0.02', reason: 'x', dryRun: false }); await no('buy', { amount: '0.01' }, /day/)
  await no('buy', { amount: '0.0001', reason: '' }, /reason/i); await no('sell', { amount: '999999999999' }, /holds only/)
  assert.throws(() => newPractice({ coins: [{}] }, env), /already/); assert.throws(() => newPractice({ name: '../x', coins: [{}] }, env), /letters/)
})
test('the runner rehearses, asks, trades, and rests after three refusals', async () => {
  newPractice({ name: 'run', coins: [await coin('HKT')], eth: '1', perBuy: '0.02', perDay: '0.05' }, env)
  const agent = connect({ ...env, INKGENTIC_PEN: 'practice:run' }), log = [], opt = { log: (x) => log.push(x) }, plan = (buyEth, o) => readPlan({ coins: [{ coin: 'HKT', buyEth, every: '1h' }], ...o }), trades = async () => Number((await agent.snapshot()).lineCount)
  await runner(agent, plan('0.01'), opt).round(); assert.match(log.at(-1), /dry run/); assert.equal(await trades(), 0)
  const asked = []
  await runner(agent, plan('0.01'), { ...opt, mode: 'ask', approve: async (x) => { asked.push(x); return false } }).round(); assert.equal(asked[0].side, 'buy'); assert.equal(await trades(), 0)
  const r = runner(agent, plan('0.01'), { ...opt, mode: 'send' }); await r.round(); await r.round(); assert.equal(await trades(), 1, 'one buy per hour')
  const later = { now: () => Math.floor(Date.now() / 1000) + 7200 }, big = runner(agent, plan('0.03'), { ...opt, ...later, mode: 'send' }); log.length = 0
  for (let i = 0; i < 5; i++) await big.round()
  assert.equal(log.filter((x) => /refused/.test(x)).length, 3); assert.match(log.at(-1), /rests for an hour/)
})
test('the AI trader’s answer goes through the same limits, and unknown coins are left out', async () => {
  const agent = connect({ ...env, INKGENTIC_PEN: mine, INKGENTIC_KEY: KEY }), log = [], prices = async () => [{ t: 0, o: 1, h: 1, l: 1, c: 1 }]; let facts
  const propose = async (f) => { facts = f; return { model: 'm', tokens: { in: 1, out: 1 }, say: 'ok', trades: [{ side: 'buy', coin: 'HKT', amount: '0.5', reason: 'too big' }, { side: 'buy', coin: 'SCAM', amount: '0.01', reason: 'x' }, { side: 'buy', coin: 'INKU', amount: '0.01', reason: 'fine' }] } }
  const r = runner(agent, readPlan({ ai: { goal: 'Buy a little INKU' } }), { log: (x) => log.push(x), prices, propose, mode: 'send' }); await t.test.mine({ blocks: 1 }); await r.round()
  assert.equal(facts.coins.length, 2); assert.ok(!JSON.stringify(facts).includes(KEY.slice(2)))
  assert.ok(log.some((x) => /HKT: too big -> refused/.test(x)) && log.some((x) => /SCAM is not on this pen/.test(x)) && log.some((x) => /INKU: fine -> bought/.test(x)), log.join('\n'))
  const n = log.length; await r.round(); assert.equal(log.length, n, 'waits for its next turn')
})
test('copying repeats new trades once, in proportion, and ignores old ones', async () => {
  const time = async () => Number(await t.now())
  await t.buy(lead, 'INKU', eth('0.01')); await t.test.increaseTime({ seconds: 5 }); await t.test.mine({ blocks: 1 })
  let clock = await time(); const log = [], agent = connect({ ...env, INKGENTIC_PEN: mine, INKGENTIC_KEY: KEY }), held = async (n) => (await t.snap(mine)).coins.find((c) => c.coin === COINS[n][0]).held
  const r = runner(agent, readPlan({ copy: { pen: lead, buyEth: '0.005' } }), { log: (x) => log.push(x), mode: 'send', now: () => clock }), go = async () => { await t.test.mine({ blocks: 1 }); clock = await time(); await r.round() }
  await go(); assert.match(log.at(-1), /Nothing new/); assert.equal(await held('HKT'), 0n)
  await t.buy(lead, 'HKT', eth('0.02')); await go(); await go()
  const first = await held('HKT'); assert.ok(first > 0n, log.join('\n')); assert.equal((await t.snap(mine)).coins.find((c) => c.coin === COINS.HKT[0]).cost, eth('0.005'), 'copied once')
  const theirs = (await t.snap(lead)).coins.find((c) => c.coin === COINS.HKT[0]).held
  await t.sell(lead, 'HKT', theirs / 2n); await go(); assert.ok(Math.abs(Number((await held('HKT')) * 1000n / first) - 500) <= 1)
  await t.sell(lead, 'HKT', theirs - theirs / 2n); await go(); assert.equal(await held('HKT'), 0n, log.join('\n'))
})
test('alarms: every change is told once, signed, and waits while the other side is down', async () => {
  const got = []; let up = true
  const s = createServer(async (q, a) => { let b = ''; for await (const p of q) b += p; if (up) got.push({ body: b, h: q.headers }); a.writeHead(up ? 200 : 500); a.end() }); await new Promise((r) => s.listen(0, '127.0.0.1', r))
  try {
    const seed = 'cd'.repeat(32), key = alertKey(seed), e = { ...env, INKGENTIC_WEBHOOK: `http://127.0.0.1:${s.address().port}/`, INKGENTIC_ALERT_SEED: seed }, w = watcher([lead], { env: e, client: t.client, log: () => {}, now: () => Math.floor(Date.now() / 1000) })
    await w.look(); const n = got.length; await w.look(); assert.equal(got.length, n, 'nothing new, nothing said')
    up = false; await t.buy(lead, 'HKT', eth('0.001'), { note: 'watched' }); await t.call(t.owner, lead, 'capOn'); await t.call(t.owner, lead, 'withdraw', [eth('0.1'), t.owner.account.address]); await w.look(); assert.equal(got.length, n)
    up = true; await w.look(); await w.look()
    const events = got.slice(n).map((g) => JSON.parse(g.body)); assert.deepEqual(events.map((x) => x.type), ['trade', 'cap_on', 'withdrawn']); assert.match(events[0].text, /Bought HKT for 0.001 ETH.*watched/); assert.match(events[2].text, /^0.1 ETH left/)
    const g = got.at(-1); assert.equal(verifyAlert({ body: g.body, signature: g.h['x-inkgentic-signature'], publicKey: key.publicKey }), key.fingerprint); assert.equal(verifyAlert({ body: `${g.body} `, signature: g.h['x-inkgentic-signature'], publicKey: key.publicKey }), null)
    assert.throws(() => channels({ INKGENTIC_WEBHOOK: 'http://example.com' }), /https/); assert.ok(!readFileSync(join(dir, 'watch.json'), 'utf8').includes(seed))
  } finally { s.close(); s.closeAllConnections() }
})
test('the board counts what the ledgers say', async () => {
  const b = board(t.client, t.hub), [list, stats] = [await b.agents(), await b.stats()], snaps = await Promise.all((await t.client.readContract({ address: t.hub, abi: (await import('../shared/ink.js')).hubAbi, functionName: 'latest', args: [0n, 50n] })).map(t.snap))
  assert.equal(list.agents.length, 1); const a = list.agents[0]; assert.equal(a.address, account(1).address); assert.equal(a.pens, snaps.length); assert.equal(a.rung, 'new')
  assert.equal(a.booked, formatEther(snaps.reduce((s, x) => s + x.booked, 0n))); assert.equal(stats.trades, snaps.reduce((s, x) => s + Number(x.lineCount), 0)); assert.equal(stats.ethInPens, formatEther(snaps.reduce((s, x) => s + x.ethBalance, 0n)))
  const one = await b.agent(account(1).address); assert.equal(one.latest.length, stats.trades); assert.ok(!('curve' in a))
  assert.equal((await b.pen(lead)).state, 'capped'); assert.equal(await b.pen(account(5).address), null); assert.equal((await b.agent(account(5).address)).trades, 0)
})
test('returns are measured on money at work, not on volume', () => {
  const l = (kind, at, e, c, result = 0n) => ({ kind, at, coin: 'a', ethAmount: e, coinAmount: c, result }), book = (lines, coins = []) => [{ pen: 'p', owner: 'o', lines, coins }]
  const again = Array.from({ length: 10 }, (_, i) => [l(0, i * 100000, 100n, 10n), l(1, i * 100000 + 1, 101n, 10n, 1n)]).flat(), r = record(book(again), 1_000_000)
  assert.equal(r.used, 100n); assert.equal(r.returnPct, 10); assert.equal(r.rung, 'regular'); assert.equal(r.salesWithProfit, 10)
  assert.equal(record(book([l(0, 0, 100n, 10n), l(2, 1, 900n, 10n, 800n)]), 2).booked, 0n, 'the owner’s sale is not the agent’s'); assert.equal(record(book([l(0, 0, 100n, 10n)], [{ cost: 100n, worth: null }]), 2).returnPct, -100)
  const lost = record(book([l(0, 0, 100n, 10n), l(1, 1, 50n, 10n, -50n), l(0, 2, 100n, 10n)], [{ cost: 100n, worth: 100n }]), 3); assert.equal(lost.used, 150n)
  assert.deepEqual(ranked([{ rung: 'new', returnPct: 900, first: 1 }, { rung: 'long', returnPct: -5 }, { rung: 'regular', returnPct: 3 }]).map((x) => x.returnPct), [3, -5, 900])
})
test('the source check accepts this contract and nothing else', async () => {
  assert.equal((await verify(t.client, t.hub)).ok, true); assert.equal((await verify(t.client, account(7).address)).ok, false); assert.equal((await verify(t.client, COINS.HKT[0])).ok, false); assert.equal((await verify(t.client, lead)).ok, false)
})
