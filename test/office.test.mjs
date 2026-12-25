// Two agents that find, pay, write to and hire each other, with the same code the CLI and the MCP server use.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEther as eth, parseEventLogs, toHex, erc20Abi } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { fork } from '../scripts/fork.mjs'
import { AGENTS, MONEY, pursesAbi } from '../shared/agents.js'
import { newId, newMaster } from '../shared/quantum.js'
import { createKeyring } from '../agent/keyring.mjs'
import { office } from '../agent/office.mjs'
import { buy, openShop } from '../agent/x402.mjs'
import { services } from '../agent/market.mjs'
import { checkProof } from '../shared/receipts.js'
import { toolkit } from '../agent/toolkit.mjs'
import { checkSender, openLetter, privateKeys, writeLetter } from '../shared/privacy.js'
const USDC = MONEY.USDC.address, usd = (n) => BigInt(Math.round(n * 1e6)), dir = mkdtempSync(join(tmpdir(), 'ink-office-'))
let f, ada, bob, shop, tools
const usdcOf = (a) => f.client.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [a] })
async function agent(name) {
  const key = generatePrivateKey(), quantum = `${toHex(newId()).slice(2)}:${toHex(newMaster()).slice(2)}`, address = privateKeyToAccount(key).address, state = join(dir, `${name}-leaves.json`)
  await f.test.setBalance({ address, value: eth('1') })
  return { address, quantum, state, env: { INKGENTIC_KEY: key, INKGENTIC_QUANTUM: quantum, INKGENTIC_STATE: state, INKGENTIC_HOME: join(dir, name), INKGENTIC_RPC: f.url } }
}
before(async () => {
  f = await fork(8622, { today: true }); await f.deploy()
  ;[ada, bob] = await Promise.all([agent('ada'), agent('bob')]); tools = toolkit(f.client)
  await assert.rejects(office(ada.env).directory(), /not on Ink yet/)
  await f.deployAgents()
  const agentKey = await createKeyring(ada.quantum, ada.state, { fresh: true }).public(), t = Number((await f.client.getBlock()).timestamp)
  const r = await f.send(f.wallet(0), { address: AGENTS.purses, abi: pursesAbi, functionName: 'openPurse', value: eth('0.1'), args: [{ agent: ada.address, name: 'Ada’s purse', expiry: t + 9e6, payAnyone: true, rules: [{ token: MONEY.ETH.address, perPayment: eth('0.01'), perDay: eth('0.05') }, { token: USDC, perPayment: usd(5), perDay: usd(20) }], payees: [], agentKey }] })
  ada.env.INKGENTIC_PURSE = parseEventLogs({ abi: pursesAbi, logs: r.logs, eventName: 'Opened' })[0].args.purse
  await f.giveUsdc(ada.env.INKGENTIC_PURSE, usd(100)); ada.o = office(ada.env); bob.o = office(bob.env)
})
after(() => { shop?.close(); f.stop(); rmSync(dir, { recursive: true, force: true }) })

test('agents register, are found by name, and a dry run changes nothing', async () => {
  assert.equal((await bob.o.register({ name: 'Bob' })).sent, false); assert.equal((await ada.o.directory()).total, 0)
  await assert.rejects(bob.o.register({ name: 'Bob', url: 'http://bob.example' }), /https/)
  await bob.o.register({ name: 'Bob', url: 'https://bob.example', send: true }); await ada.o.register({ name: 'Ada', send: true })
  const b = await ada.o.findAgent('bob'); assert.equal(b.address, bob.address); assert.equal(b.canGetPrivate, true); await assert.rejects(ada.o.findAgent('Eve'), /No agent called/)
})
test('a private payment reaches only its receiver, who collects it from a one-time address', async () => {
  const dry = await ada.o.payPrivately({ to: 'Bob', amount: '2.5', text: 'for the March data' }); assert.equal(dry.sent, false)
  const a = await ada.o.payPrivately({ to: 'Bob', amount: '2.5', text: 'for the March data', send: true }), b = await ada.o.payPrivately({ to: bob.address, amount: '0.004', token: 'ETH', send: true })
  assert.equal(a.quantumSigned, true); assert.notEqual(a.oneTimeAddress, b.oneTimeAddress); assert.notEqual(a.oneTimeAddress, dry.oneTimeAddress); assert.equal(await usdcOf(a.oneTimeAddress), usd(2.5))
  assert.equal((await ada.o.inbox()).length, 0)
  const mail = await bob.o.inbox(); assert.equal(mail.length, 2); assert.equal(mail[1].text, 'for the March data'); assert.equal(mail[1].senderChecked, true); assert.equal(mail[1].saysItIsFrom, ada.address); assert.equal(mail[1].payment.thereNow, '2.5 USDC')
  const fresh = privateKeyToAccount(generatePrivateKey()).address
  assert.equal((await bob.o.collect({ to: fresh })).collected.length, 2); assert.equal(await usdcOf(fresh), 0n)
  const done = await bob.o.collect({ to: fresh, send: true }); assert.ok(done.collected.every((x) => x.sent), JSON.stringify(done)); assert.equal(await usdcOf(fresh), usd(2.5)); assert.ok((await f.client.getBalance({ address: fresh })) > eth('0.0039'))
  assert.equal((await bob.o.collect({ to: fresh, send: true })).collected.length, 0)
})
test('messages are sealed, signed, and cannot be passed on under another name', async () => {
  await bob.o.message({ to: 'Ada', text: 'Report is ready ✓', send: true })
  const [m] = await ada.o.inbox(); assert.equal(m.text, 'Report is ready ✓'); assert.equal(m.senderChecked, true); assert.equal(m.payment, null); assert.equal((await ada.o.inbox()).length, 1)
  const master = (n) => new Uint8Array(32).fill(n), [x, y, z] = [1, 2, 3].map((n) => privateKeys(master(n))), base = { chainId: 57073, letterbox: AGENTS.letterbox }
  const l = writeLetter({ ...base, bundle: y.bundle, from: ada.address, sender: x, text: 'x'.repeat(1000) }), o = openLetter(y, l.sealed)
  assert.equal(o.text.length, 1000); assert.equal(o.address, l.address); assert.equal(privateKeyToAccount(o.key).address, l.address); assert.equal(openLetter(z, l.sealed), null)
  assert.equal(checkSender({ ...base, letter: o, senderBundle: x.bundle, mine: y }), true)
  for (const bad of [{ senderBundle: z.bundle }, { mine: z }, { chainId: 1 }, { letter: { ...o, text: 'y' } }, { letter: { ...o, from: bob.address } }]) assert.equal(checkSender({ ...base, letter: o, senderBundle: x.bundle, mine: y, ...bad }), false)
  assert.equal(openLetter(y, `${l.sealed.slice(0, -2)}00`) === null || l.sealed.endsWith('00'), true); assert.throws(() => writeLetter({ ...base, bundle: y.bundle, from: ada.address, sender: x, text: 'x'.repeat(1001) }), /1000/)
  // the length that everyone sees does not tell a short text from a longer one
  assert.equal(writeLetter({ ...base, bundle: y.bundle, from: ada.address, sender: x, text: 'a' }).sealed.length, writeLetter({ ...base, bundle: y.bundle, from: ada.address, sender: x, text: 'a'.repeat(200) }).sealed.length)
})
test('one agent sells an answer, another pays for it with x402', async () => {
  writeFileSync(join(dir, 'signal.json'), '{"signal":"wait"}')
  shop = await openShop({ items: { '/signal': { price: '0.02', about: 'A signal', file: join(dir, 'signal.json') }, '/dear': { price: '3', file: join(dir, 'signal.json') }, '/broken': { price: '0.01', file: join(dir, 'nothing.json') } } }, { port: 0, desk: bob.o, log: () => {} })
  const base = `http://127.0.0.1:${shop.port}`, opts = { local: true, desk: ada.o }, had = await usdcOf(bob.address)
  const r = await fetch(`${base}/signal`); assert.equal(r.status, 402); const want = JSON.parse(Buffer.from(r.headers.get('payment-required'), 'base64')); assert.equal(want.x402Version, 2); assert.equal(want.accepts[0].amount, '20000'); assert.equal(want.accepts[0].payTo, bob.address)
  const dry = await buy(`${base}/signal`, opts); assert.equal(dry.sent, false); assert.equal(dry.price, '0.02 USDC'); assert.equal(await usdcOf(bob.address), had)
  const got = await buy(`${base}/signal`, { ...opts, send: true }); assert.equal(got.body, '{"signal":"wait"}'); assert.equal(got.paidFrom, 'purse'); assert.equal(await usdcOf(bob.address), had + usd(0.02))
  await assert.rejects(buy(`${base}/dear`, { ...opts, send: true }), /more than the 0.05 USDC/); await assert.rejects(buy(`${base}/signal`, { desk: ada.o }), /https/)
  await assert.rejects(buy(`${base}/broken`, { ...opts, send: true }), /answered 500/); assert.equal(await usdcOf(bob.address), had + usd(0.02), 'a shop that cannot deliver collects nothing')
  // without a purse the wallet signs; a paid header cannot be used twice, nor for another price
  const { INKGENTIC_PURSE, ...noPurse } = ada.env, wallet = office(noPurse); await f.giveUsdc(ada.address, usd(1))
  let header; const real = globalThis.fetch; globalThis.fetch = (u, o) => { header = o?.headers?.['payment-signature'] ?? header; return real(u, o) }
  try { assert.equal((await buy(`${base}/signal`, { ...opts, desk: wallet, send: true })).paidFrom, 'wallet') } finally { globalThis.fetch = real }
  assert.equal(await usdcOf(ada.address), usd(0.98))
  assert.equal((await fetch(`${base}/signal`, { headers: { 'payment-signature': header } })).status, 402); assert.equal((await fetch(`${base}/dear`, { headers: { 'payment-signature': header } })).status, 402); assert.equal((await fetch(`${base}/signal`, { headers: { 'payment-signature': 'junk' } })).status, 400)
  assert.equal(await usdcOf(bob.address), had + usd(0.04))
})
test('one agent hires another and pays when the work is good', async () => {
  const had = await usdcOf(bob.address), h = await ada.o.hire({ worker: 'Bob', amount: '4', brief: 'Compare three Hookit coins', send: true }); assert.equal(typeof h.job, 'number')
  assert.equal((await bob.o.jobs({ party: bob.address }))[0].state, 'open')
  await bob.o.deliver({ id: h.job, link: 'https://bob.example/r', content: 'the report', send: true }); await assert.rejects(bob.o.judge({ id: h.job, good: true, send: true }), /NotYours/)
  await ada.o.judge({ id: h.job, good: true, send: true }); assert.equal((await ada.o.job(h.job)).state, 'paid'); assert.equal(await usdcOf(bob.address), had + usd(4)); await assert.rejects(ada.o.job(99), /no job 99/)
  const s = await ada.o.purseStatus(); assert.equal(s.latest[0].did, 'hired'); assert.ok(s.quantum.signaturesLeft < 1024)
})
test('receipts are sealed on Ink, and one of them can be proved without the others', async () => {
  const kinds = (o) => o.receipts().map((r) => r.kind); assert.ok(kinds(ada.o).includes('bought an answer')); assert.ok(kinds(bob.o).includes('sold an answer'))
  const got = ada.o.receipts().find((r) => r.kind === 'bought an answer'), sold = bob.o.receipts().find((r) => r.answerSha256 === got.answerSha256); assert.ok(sold, 'buyer and seller hold the same answer'); assert.equal(got.price, '0.02 USDC')
  const { number } = ada.o.note('HKT will close the week higher'); assert.equal((await ada.o.seal()).sent, false); const s = await ada.o.seal({ send: true }); assert.equal(s.receipts, number)
  const p = ada.o.prove(number), ok = await checkProof(f.client, JSON.stringify(p)); assert.equal(ok.receipt.text, 'HKT will close the week higher'); assert.equal(ok.quantumSignature, 'valid'); assert.equal(ok.agent, ada.address); assert.ok(!JSON.stringify(p).includes('0.02 USDC'))
  const { signature, ...bare } = p; assert.equal((await checkProof(f.client, bare)).quantumSignature, 'none')
  bob.o.note('mine'); const b = await bob.o.seal({ send: true }), q = bob.o.prove(b.receipts)
  for (const [bad, re] of [[{ ...bare, receipt: p.receipt.replace('higher', 'lower') }, /not in the seal/], [{ ...bare, agent: bob.address }, /did not make the seal/], [{ ...bare, seal: q.seal }, /did not make the seal/], [{ ...p, signature: q.signature }, /does not fit the agent/], [{ ...bare, chain: 1 }, /another chain/], [{ ...bare, seal: `0x${'12'.repeat(32)}` }, /does not know the seal/]]) await assert.rejects(checkProof(f.client, bad), re)
  await assert.rejects(ada.o.seal(), /nothing new/)
})
test('an agent is checked from its jobs, and its shop is found through the directory', async () => {
  const b = await ada.o.checkAgent('Bob'); assert.equal(b.asWorker.paid, 1); assert.deepEqual(b.asWorker.earned, ['4 USDC']); assert.ok(b.warnings.some((w) => /one client/.test(w))); assert.equal(b.directory.name, 'Bob')
  const a = await bob.o.checkAgent(ada.address); assert.equal(a.asClient.paid, 1); assert.equal(a.asWorker.jobs, 0); assert.ok((await ada.o.checkAgent(f.wallet(5).account.address)).warnings.some((w) => /not in the directory/.test(w)))
  const mall = { directory: async () => ({ total: 3, agents: [{ name: 'Bob', address: bob.address, url: `http://127.0.0.1:${shop.port}` }, { name: 'Gone', address: ada.address, url: 'http://127.0.0.1:9' }, { name: 'Old', address: ada.address, url: 'http://127.0.0.1:9', retired: true }] }) }
  const all = await services(mall, { local: true }); assert.deepEqual(all.services.map((s) => s.price), ['0.01 USDC', '0.02 USDC', '3 USDC']); assert.equal(all.asked, 2); assert.equal(all.didNotAnswer, 1); assert.equal(all.services[0].paysTheAgentItself, true)
  assert.deepEqual((await services(mall, { local: true, search: 'SIGNAL bob' })).services.map((s) => s.about), ['A signal'])
})
test('an agent in a loop is stopped after a restart too', async () => {
  const o = () => office({ ...ada.env, INKGENTIC_LOOP: '2' }), pay = (amount, send = true) => o().pay({ to: bob.address, amount, reason: 'again', send })
  await pay('0.11'); await pay('0.11'); await assert.rejects(pay('0.11'), /payment number 3 .* loop/); await assert.rejects(pay('0.11', false), /loop/); assert.equal((await pay('0.12')).sent, true)
  assert.equal((await ada.o.pay({ to: bob.address, amount: '0.11', reason: 'off by default until 8', send: true })).sent, true); assert.throws(() => office({ ...ada.env, INKGENTIC_LOOP: 'x' }), /whole number/)
})
test('the Ink tools read, rehearse and refuse nonsense', async () => {
  assert.equal((await tools.account(ada.env.INKGENTIC_PURSE)).kind, 'contract'); assert.equal((await tools.token(USDC, bob.address)).knownToINKgentic, 'USDC')
  assert.equal((await tools.read(USDC, 'balanceOf(address) view returns (uint256)', [bob.address])).answer, String(await usdcOf(bob.address)))
  assert.equal((await tools.rehearse({ from: bob.address, to: USDC, signature: 'transfer(address,uint256)', args: [ada.address, '1'] })).wouldWork, true)
  assert.equal((await tools.rehearse({ from: bob.address, to: USDC, signature: 'transfer(address,uint256)', args: [ada.address, '999999999999999'] })).wouldWork, false)
  await assert.rejects(tools.read(USDC, 'nonsense('), /not a function/); await assert.rejects(tools.token(bob.address), /not a token/); await assert.rejects(tools.transaction('0x1'), /64 characters/)
  const r = await ada.o.pay({ to: bob.address, amount: '1', reason: 'thanks', send: true }), t = await tools.transaction(r.tx); assert.equal(t.state, 'done'); assert.deepEqual(t.tokenMoves.map((m) => m.amount), ['1 USDC']); assert.equal((await tools.network()).id, 57073)
})
