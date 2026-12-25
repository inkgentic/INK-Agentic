// Invoices, repeating payments and the purse alarm, against a private copy of Ink.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { erc20Abi, encodeFunctionData, parseEther as eth, parseEventLogs, toHex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { fork } from '../scripts/fork.mjs'
import { AGENTS, MONEY, purseAbi, pursesAbi } from '../shared/agents.js'
import { checkInvoice, checkPaid, draftInvoice, finishInvoice, invoiceLink, invoiceText, paymentCall, readInvoice } from '../shared/invoice.js'
import { outlook, periodAt, readSchedule, startOf } from '../shared/schedule.js'
import { newId, newMaster } from '../shared/quantum.js'
import { createKeyring } from '../agent/keyring.mjs'
import { office } from '../agent/office.mjs'
import { makeInvoice, payInvoice, standing } from '../agent/billing.mjs'
import { watcher } from '../agent/watch.mjs'
import { Plain } from '../agent/plain.mjs'

const dir = mkdtempSync(join(tmpdir(), 'inkgentic-billing-')), USDC = MONEY.USDC.address, usd = (n) => BigInt(Math.round(n * 1e6)), DAY = 86400
let f, ada, bob, purse
const usdcOf = (a) => f.client.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [a] }), owner = (functionName, args) => f.send(f.wallet(0), { address: purse, abi: purseAbi, functionName, args })
async function agent(name) {
  const key = generatePrivateKey(), quantum = `${toHex(newId()).slice(2)}:${toHex(newMaster()).slice(2)}`, address = privateKeyToAccount(key).address, state = join(dir, `${name}-leaves.json`)
  await f.test.setBalance({ address, value: eth('1') })
  return { address, quantum, state, env: { INKGENTIC_KEY: key, INKGENTIC_QUANTUM: quantum, INKGENTIC_STATE: state, INKGENTIC_HOME: join(dir, name), INKGENTIC_RPC: f.url } }
}
before(async () => {
  f = await fork(8623, { today: true }); await f.deploy(); await f.deployAgents(); [ada, bob] = await Promise.all([agent('ada'), agent('bob')])
  const agentKey = await createKeyring(ada.quantum, ada.state, { fresh: true }).public(), t = Number((await f.client.getBlock()).timestamp)
  const r = await f.send(f.wallet(0), { address: AGENTS.purses, abi: pursesAbi, functionName: 'openPurse', value: eth('0.05'), args: [{ agent: ada.address, name: 'Ada’s purse', expiry: t + 9e6, payAnyone: true, rules: [{ token: MONEY.ETH.address, perPayment: eth('0.01'), perDay: eth('0.05') }, { token: USDC, perPayment: usd(5), perDay: usd(20) }], payees: [], agentKey }] })
  purse = ada.env.INKGENTIC_PURSE = parseEventLogs({ abi: pursesAbi, logs: r.logs, eventName: 'Opened' })[0].args.purse
  await f.giveUsdc(purse, usd(100)); ada.o = office(ada.env); bob.o = office(bob.env)
})
after(() => { f.stop(); rmSync(dir, { recursive: true, force: true }) })

test('an agent sends an invoice, another pays it once, and anyone can check that on Ink', async () => {
  const i = await makeInvoice(bob.o, { amount: '2.5', text: 'March report ✓' }); assert.match(i.number, /^INV-[0-9a-f]{32}$/); assert.equal(i.quantumSigned, true); assert.match(i.link, /^https:\/\/inkgentic\.trade\/invoice#/); assert.ok(i.link.length < 900, String(i.link.length))
  let see = await checkInvoice(f.client, i.link); assert.equal(see.paid, null); assert.equal(see.asks, '2.5 USDC'); assert.equal(see.text, 'March report ✓'); assert.equal(see.quantumSignature, 'none'); assert.ok(see.warnings.some((w) => /not in the agent directory/.test(w)))
  assert.equal((await checkInvoice(f.client, i.invoice)).quantumSignature, 'unknown'); await bob.o.register({ name: 'Bob', send: true })
  see = await checkInvoice(f.client, JSON.stringify(i.invoice)); assert.equal(see.quantumSignature, 'valid'); assert.equal(see.issuerName, 'Bob'); assert.deepEqual(see.warnings, [])
  const had = await usdcOf(bob.address); assert.equal((await payInvoice(ada.o, { invoice: i.link })).sent, false); assert.equal(await usdcOf(bob.address), had)
  const p = await payInvoice(ada.o, { invoice: i.link, send: true }); assert.equal(p.sent, true); assert.equal(await usdcOf(bob.address), had + usd(2.5))
  const done = await checkInvoice(f.client, p.receiptLink); assert.equal(done.paid.got, '2.5 USDC'); assert.equal(done.paid.tx, p.tx)
  const memo = (await ada.o.purseStatus()).latest[0].memo; assert.ok(memo.startsWith(i.number)); assert.ok(!memo.includes('March'), 'the text stays off Ink')
  await assert.rejects(payInvoice(ada.o, { invoice: i.link, send: true }), /already paid/); assert.equal(await usdcOf(bob.address), had + usd(2.5))
  await assert.rejects(payInvoice(bob.o, { invoice: i.link, send: true }), /INKGENTIC_PURSE/)
})
test('a changed or forged invoice is refused', async () => {
  const { invoice: x } = await makeInvoice(bob.o, { amount: '1', text: 'one' }), other = f.wallet(3).account.address, swap = (k, v) => JSON.stringify({ ...JSON.parse(x.body), [k]: v })
  for (const bad of [{ ...x, body: swap('payTo', other) }, { ...x, body: swap('amount', '9') }, { ...x, body: swap('issuer', other) }]) await assert.rejects(readInvoice(bad), /signature does not fit/)
  for (const bad of ['', '{}', 'https://x/invoice#', 'https://x/invoice#%%%', { ...x, signature: '0x12' }, { ...x, quantumSignature: 'zz' }, { ...x, tx: 'javascript:1' }, 'x'.repeat(40_000)]) await assert.rejects(readInvoice(bad), /not an invoice/)
  for (const bad of [swap('extra', 1), swap('token', 'ETH'), swap('amount', '-1'), swap('text', 'a\u202eb'), swap('due', 1)]) await assert.rejects(readInvoice({ ...x, body: bad }), /not filled in/)
  const mine = await makeInvoice(ada.o, { amount: '1', text: 'two' }); await assert.rejects(checkInvoice(f.client, { ...x, quantumSignature: mine.invoice.quantumSignature }), /ML-DSA-65 signature does not fit/)
  const wallet = f.wallet(3), sign = async (o) => { const body = draftInvoice({ chain: 57073, issuer: wallet.account.address, amount: '1', text: 'x', ...o }); return finishInvoice(body, await wallet.signMessage({ message: invoiceText(body) })) }
  const old = await sign({ now: Math.floor(Date.now() / 1000) - 9 * DAY }); assert.equal((await checkInvoice(f.client, old)).late, true); await assert.rejects(payInvoice(ada.o, { invoice: old, send: true }), /past its last day/)
  await assert.rejects(checkInvoice(f.client, await sign({ chain: 1 })), /another chain/); assert.ok((await checkInvoice(f.client, await sign({ payTo: bob.address }))).warnings.some((w) => /another address/.test(w)))
  assert.throws(() => draftInvoice({ chain: 1, issuer: bob.address, amount: '1', token: 'ETH', text: 'x' }), /USDC or USDT0/)
})
test('a plain wallet can pay, and one payment never counts for two invoices', async () => {
  const w = f.wallet(2), at = w.account.address; await f.giveUsdc(at, usd(50))
  const [a, b] = await Promise.all([1, 2].map((n) => makeInvoice(bob.o, { amount: '3', text: `no. ${n}` }).then((i) => readInvoice(i.invoice))))
  const go = async (tx) => { const hash = await w.sendTransaction(tx); await f.client.waitForTransactionReceipt({ hash }); return hash }
  const paid = await go(paymentCall(a)); assert.equal((await checkPaid(f.client, a, paid)).got, '3 USDC'); assert.equal((await checkInvoice(f.client, invoiceLink(a.inv, { tx: paid }))).paid.sentBy.toLowerCase(), at.toLowerCase())
  await assert.rejects(checkPaid(f.client, b, paid), /does not name this invoice/)
  const both = await go({ ...paymentCall(a), data: `${paymentCall(a).data}${toHex(b.number).slice(2)}` }); for (const x of [a, b]) await assert.rejects(checkPaid(f.client, x, both), /several invoices/)
  const less = await go({ to: USDC, data: `${encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [bob.address, usd(1)] })}${toHex(b.number).slice(2)}` }); await assert.rejects(checkPaid(f.client, b, less), /paid 1 USDC of 3 USDC/)
  const wrong = await go({ to: USDC, data: `${encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [ada.address, usd(3)] })}${toHex(b.number).slice(2)}` }); await assert.rejects(checkPaid(f.client, b, wrong), /paid 0 USDC/)
  await assert.rejects(checkPaid(f.client, b, `0x${'1'.repeat(64)}`), /does not know/); await assert.rejects(checkPaid(f.client, b, '0x12'), /64 characters/)
})
test('periods: days, months of different length, a last time, and what it will cost', () => {
  const at = (s) => Date.parse(`${s}Z`) / 1000, one = (o) => readSchedule({ payments: [{ name: 'rent', to: bob.address, amount: '2', every: '1mo', from: '2027-01-31', reason: 'x', ...o }] })[0]
  const m = one(); assert.deepEqual([0, 1, 2, 12].map((k) => new Date(startOf(m, k) * 1000).toISOString().slice(0, 10)), ['2027-01-31', '2027-02-28', '2027-03-31', '2028-01-31'])
  assert.equal(periodAt(m, at('2027-01-30T23:59:59')).n, 0); assert.equal(periodAt(m, at('2027-02-27T23:59:59')).n, 1); assert.equal(periodAt(m, at('2027-02-28T00:00:00')).n, 2); assert.equal(periodAt(m, at('2030-02-01T00:00:00')).n, 37)
  const d = one({ every: '2d', from: '2027-01-01', times: 3 }); assert.equal(periodAt(d, at('2027-01-05T12:00:00')).n, 3); assert.equal(periodAt(d, at('2027-01-05T12:00:00')).next, null); assert.equal(periodAt(d, at('2027-01-09T00:00:00')).n, 5)
  assert.equal(outlook([d], [], at('2027-01-01T01:00:00')).get(USDC), usd(6)); assert.equal(outlook([d], [{ at: BigInt(at('2027-01-01T00:30:00')), kind: 0, memo: 'rent #1: x' }], at('2027-01-01T01:00:00')).get(USDC), usd(4))
  for (const [bad, re] of [[{ to: 'Bob' }, /must be an address/], [{ every: '5m' }, /12h, 1d/], [{ from: '2027-02-30' }, /first day/], [{ times: 0 }, /times/], [{ name: 'a b' }, /1 to 24/], [{ reason: '' }, /reason/], [{ amuont: '1' }, /not something/], [{ amount: 'x' }, /rent/]]) assert.throws(() => one(bad), re)
  assert.throws(() => readSchedule({ payments: [m, m] }), /./)
})
test('a repeating payment is paid once a period, also after a restart or a lost answer', async () => {
  const t0 = Number((await f.client.getBlock()).timestamp), from = new Date((t0 - 2 * DAY) * 1000).toISOString().slice(0, 10), json = { payments: [{ name: 'data', to: bob.address, amount: '1', every: '1w', from, reason: 'weekly feed' }, { name: 'big', to: bob.address, amount: '6', every: '1w', from, reason: 'over the limit' }, { name: 'later', to: bob.address, amount: '1', every: '1d', from: '2099-01-01', reason: 'not yet' }] }
  const log = [], start = (o = {}) => standing(ada.o, json, { env: ada.env, send: true, log: (x) => log.push(x), now: () => t0, ...o }), had = await usdcOf(bob.address)
  const plan = await start().plan(); assert.deepEqual(plan.payments.map((p) => p.state), ['due', 'due', 'not started']); assert.ok(plan.warnings.some((w) => /^big: 6 USDC is more than the purse allows for one/.test(w)))
  await start({ send: false }).round(); assert.equal(await usdcOf(bob.address), had); assert.ok(log.some((l) => /^data: dry run/.test(l)))
  const s = start(); await s.round(); await s.round(); await start().round(); assert.equal(await usdcOf(bob.address), had + usd(1)); assert.ok(log.some((l) => /^big: refused/.test(l))); assert.equal((await ada.o.purseStatus()).latest[0].memo, 'data #1: weekly feed')
  await start({ now: () => t0 + 7 * DAY }).round(); assert.equal(await usdcOf(bob.address), had + usd(2)) // a new period
  // the answer got lost: nothing is sent again for an hour
  const lost = { ...ada.o, pay: async (x) => { if (x.send) throw new Plain('no answer'); return ada.o.pay(x) } }, only = { payments: [{ ...json.payments[0], name: 'lost' }] }, again = (desk, now) => standing(desk, only, { env: ada.env, send: true, log: (x) => log.push(x), now: () => now }).round()
  await again(lost, t0); await again(ada.o, t0 + 60); assert.equal(await usdcOf(bob.address), had + usd(2)); assert.ok(log.some((l) => /Waiting an hour/.test(l))); await again(ada.o, t0 + 3700); assert.equal(await usdcOf(bob.address), had + usd(3))
  assert.throws(() => standing(bob.o, json, { env: bob.env }), /INKGENTIC_PURSE/)
})
test('the alarm tells about a purse: payments, changes, money that leaves, and work to judge', async () => {
  const env = { INKGENTIC_HOME: join(dir, 'watch') }, got = [], look = async () => { got.length = 0; await watcher([purse], { env, client: f.client, log: () => {}, to: [{ name: 'test', send: async (e) => got.push(e) }] }).look(); return got.map((e) => e.type) }
  assert.deepEqual(await look(), []); assert.deepEqual(await look(), [])
  await ada.o.pay({ to: bob.address, amount: '1.5', reason: 'one chart', send: true }); await ada.o.payPrivately({ to: 'Bob', amount: '0.5', text: 'secret', send: true }); assert.deepEqual(await look(), ['payment', 'payment', 'payment'], 'the private one also gives a little ETH to collect it with'); assert.match(got[0].text, /Paid 1.5 USDC.*one chart/); assert.match(got[1].text, /Paid privately/)
  await owner('withdraw', [USDC, usd(10), f.wallet(0).account.address]); assert.deepEqual(await look(), ['withdrawn']); assert.match(got[0].text, /^10 USDC left/); assert.equal(got[0].urgent, true)
  await f.giveUsdc(purse, (await usdcOf(purse)) + usd(4)); assert.deepEqual(await look(), ['added'])
  await owner('setRule', [{ token: USDC, perPayment: usd(5), perDay: usd(30) }]); await owner('setPayAnyone', [false]); await owner('setPayee', [bob.address, true]); assert.deepEqual((await look()).sort(), ['anyone', 'limits', 'payees'])
  await owner('setCap', [true]); assert.deepEqual(await look(), ['cap_on']); await owner('setCap', [false]); assert.deepEqual(await look(), ['cap_off']); assert.equal(got[0].urgent, true)
  const { job } = await ada.o.hire({ worker: bob.address, amount: '2', brief: 'Compare pools', send: true }); assert.deepEqual(await look(), ['payment']); assert.match(got[0].text, /Locked for a job/)
  await bob.o.deliver({ id: job, link: 'https://bob.example/r', send: true }); assert.ok((await look()).includes(`job_${job}`)); assert.ok(!(await look()).includes(`job_${job}`), 'said once')
  await ada.o.judge({ id: job, good: true, send: true }); assert.deepEqual(await look(), []); assert.ok(!readFileSync(join(dir, 'watch', 'watch.json'), 'utf8').includes(`"job_${job}"`))
})
