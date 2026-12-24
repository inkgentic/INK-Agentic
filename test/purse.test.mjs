// The agents' contracts on a private copy of Ink: what they allow and what they refuse.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { encodeFunctionData, erc20Abi, parseEther as eth, parseEventLogs, toHex, zeroAddress as ETH } from 'viem'
import { fork, account } from '../scripts/fork.mjs'
import { AGENTS, MONEY, directoryAbi, jobsAbi, letterboxAbi, purseAbi, purseDigest, pursesAbi } from '../shared/agents.js'
import { NO_KEY, newId, newMaster, publicKey, signingKey } from '../shared/quantum.js'
const USDC = MONEY.USDC.address, usd = (n) => BigInt(Math.round(n * 1e6)), who = (i) => account(i).address, far = 2n ** 40n
const HOUR = 3600, DAY = 86400, [OWNER, AGENT, SHOP, STRANGER] = [0, 1, 2, 3]
let f
before(async () => { f = await fork(8621); await f.deploy(); const gas = await f.deployAgents(); console.log(`# gas to create them: ${JSON.stringify(gas, (_, x) => (typeof x === 'bigint' ? Number(x) : x))}`) })
after(() => f.stop())
const now = async () => Number((await f.client.getBlock()).timestamp)
const send = (i, address, abi, functionName, args = [], value) => f.send(f.wallet(i), { address, abi, functionName, args, value })
const p = (i, purse, fn, args) => send(i, purse, purseAbi, fn, args), j = (i, fn, args, value) => send(i, AGENTS.jobs, jobsAbi, fn, args, value)
const see = (address, abi, functionName, args = []) => f.client.readContract({ address, abi, functionName, args })
const usdcOf = (a) => see(USDC, erc20Abi, 'balanceOf', [a])
const refuses = (promise, error) => assert.rejects(promise, (e) => { const got = e.walk?.((x) => x?.data?.errorName)?.data?.errorName; assert.equal(got, error, `expected ${error}, got ${got ?? e.shortMessage ?? e.message}`); return true })
async function open(o = {}) {
  const setup = { agent: who(AGENT), name: 'Test purse', expiry: (await now()) + 30 * DAY, payAnyone: false, rules: [{ token: ETH, perPayment: eth('0.01'), perDay: eth('0.02') }, { token: USDC, perPayment: usd(5), perDay: usd(8) }], payees: [who(SHOP)], agentKey: NO_KEY, ...o }
  const r = await send(OWNER, AGENTS.purses, pursesAbi, 'openPurse', [setup], eth('0.1')), purse = parseEventLogs({ abi: pursesAbi, logs: r.logs, eventName: 'Opened' })[0].args.purse
  await f.giveUsdc(purse, usd(100))
  return purse
}

test('a purse pays listed payees inside its limits, and nothing else', async () => {
  const purse = await open(), before = await usdcOf(who(SHOP))
  await p(AGENT, purse, 'pay', [USDC, who(SHOP), usd(5), 'data feed'])
  assert.equal(await usdcOf(who(SHOP)), before + usd(5))
  await refuses(p(AGENT, purse, 'pay', [USDC, who(SHOP), usd(5.1), 'x']), 'OverPerPayment')
  await refuses(p(AGENT, purse, 'pay', [USDC, who(SHOP), usd(4), 'x']), 'OverPerDay')
  await refuses(p(AGENT, purse, 'pay', [USDC, who(STRANGER), usd(1), 'x']), 'PayeeNotAllowed')
  await refuses(p(AGENT, purse, 'pay', [MONEY.USDT0.address, who(SHOP), usd(1), 'x']), 'TokenNotAllowed')
  await refuses(p(AGENT, purse, 'pay', [USDC, who(SHOP), usd(1), '']), 'NeedsMemo')
  await refuses(p(AGENT, purse, 'pay', [USDC, who(SHOP), usd(1), 'x'.repeat(161)]), 'NeedsMemo')
  await refuses(p(STRANGER, purse, 'pay', [USDC, who(SHOP), usd(1), 'x']), 'NotAgent')
  await refuses(p(OWNER, purse, 'pay', [USDC, who(SHOP), usd(1), 'x']), 'NotAgent')
  await p(AGENT, purse, 'pay', [ETH, who(SHOP), eth('0.01'), 'tip'])
  const lines = await see(purse, purseAbi, 'lines', [0n, 10n]); assert.equal(lines.length, 2); assert.equal(lines[0].memo, 'tip'); assert.equal(lines[1].amount, usd(5))
  const s = await see(purse, purseAbi, 'snapshot'); assert.equal(s.tokens[1].leftToday, usd(3)); assert.deepEqual(s.payees, [who(SHOP)])
})
test('the agent cannot touch the settings or withdraw; the owner can', async () => {
  const purse = await open()
  for (const [fn, args] of [['withdraw', [USDC, 1n, who(AGENT)]], ['setRule', [{ token: USDC, perPayment: 1n, perDay: 1n }]], ['setPayee', [who(AGENT), true]], ['setPayAnyone', [true]], ['setAgent', [who(STRANGER), NO_KEY]], ['setExpiry', [1]], ['setCap', [false]]]) await refuses(p(AGENT, purse, fn, args), 'NotOwner')
  await refuses(p(OWNER, purse, 'open', [who(OWNER), { agent: who(AGENT), name: 'x', expiry: 1, payAnyone: true, rules: [], payees: [], agentKey: NO_KEY }]), 'OnlyFactory')
  await p(OWNER, purse, 'setCap', [true]); await refuses(p(AGENT, purse, 'pay', [USDC, who(SHOP), 1n, 'x']), 'Capped'); await p(OWNER, purse, 'setCap', [false])
  await p(OWNER, purse, 'setPayee', [who(SHOP), false]); await refuses(p(AGENT, purse, 'pay', [USDC, who(SHOP), 1n, 'x']), 'PayeeNotAllowed')
  await p(OWNER, purse, 'setPayAnyone', [true]); await p(AGENT, purse, 'pay', [USDC, who(STRANGER), 1n, 'x'])
  await p(OWNER, purse, 'setRule', [{ token: USDC, perPayment: 0n, perDay: 0n }]); await refuses(p(AGENT, purse, 'pay', [USDC, who(SHOP), 1n, 'x']), 'TokenNotAllowed')
  await refuses(p(OWNER, purse, 'setRule', [{ token: USDC, perPayment: 2n, perDay: 1n }]), 'BadLimits')
  await p(OWNER, purse, 'setExpiry', [1]); await refuses(p(AGENT, purse, 'pay', [ETH, who(SHOP), 1n, 'x']), 'Expired')
  const had = await usdcOf(who(OWNER)); await p(OWNER, purse, 'withdraw', [USDC, usd(50), who(OWNER)]); assert.equal(await usdcOf(who(OWNER)), had + usd(50))
  await p(OWNER, purse, 'withdraw', [ETH, eth('0.1'), who(OWNER)]); assert.equal(await f.client.getBalance({ address: purse }), 0n)
})
test('with a quantum key, the agent’s wallet alone cannot pay', async () => {
  const key = await signingKey(newMaster(), newId()), purse = await open({ agentKey: publicKey(key) }), other = await open({ agentKey: publicKey(key) })
  const pay = [USDC, who(SHOP), usd(1), 'signed'], data = encodeFunctionData({ abi: purseAbi, functionName: 'pay', args: pay })
  const sign = (leaf, at = purse, d = data, until = far) => toHex(key.sign(leaf, purseDigest({ chainId: 57073, purse: at, data: d, deadline: until })))
  await refuses(p(AGENT, purse, 'pay', pay), 'QuantumLocked')
  const sig = sign(0)
  await refuses(p(STRANGER, purse, 'signed', [data, far, sig]), 'NotAgent')
  await refuses(p(AGENT, other, 'signed', [data, far, sig]), 'QuantumSignatureWrong')
  await refuses(p(AGENT, purse, 'signed', [encodeFunctionData({ abi: purseAbi, functionName: 'pay', args: [USDC, who(SHOP), usd(2), 'signed'] }), far, sig]), 'QuantumSignatureWrong')
  const r = await p(AGENT, purse, 'signed', [data, far, sig]); console.log(`# payment with a quantum signature: ${r.gasUsed} gas`)
  await refuses(p(AGENT, purse, 'signed', [data, far, sig]), 'QuantumLeafSpent')
  await refuses(p(AGENT, purse, 'signed', [data, 1n, sign(1, purse, data, 1n)]), 'QuantumTooLate')
  // the signature opens the agent's functions only, never the owner's
  const steal = encodeFunctionData({ abi: purseAbi, functionName: 'withdraw', args: [USDC, 1n, who(AGENT)] })
  await refuses(p(AGENT, purse, 'signed', [steal, far, sign(2, purse, steal)]), 'NotOwner')
  const nested = encodeFunctionData({ abi: purseAbi, functionName: 'signed', args: [data, far, sign(4)] })
  await refuses(p(AGENT, purse, 'signed', [nested, far, sign(3, purse, nested)]), 'Busy')
  await p(OWNER, purse, 'setAgent', [who(AGENT), NO_KEY]); await p(OWNER, purse, 'setAgent', [who(AGENT), publicKey(key)])
  await refuses(p(AGENT, purse, 'signed', [data, far, sig]), 'QuantumLeafSpent')
})
test('an authorization lets one payee collect one amount once', async () => {
  const purse = await open(), t = await now(), nonce = `0x${'07'.repeat(32)}`, abi = [{ type: 'function', name: 'transferWithAuthorization', stateMutability: 'nonpayable', outputs: [], inputs: ['address', 'address', 'uint256', 'uint256', 'uint256', 'bytes32', 'bytes'].map((type, i) => ({ type, name: `a${i}` })) }]
  const args = [USDC, who(SHOP), usd(2), 0n, BigInt(t + HOUR), nonce, 'x402'], take = (o = {}) => { const a = [purse, who(SHOP), usd(2), 0n, BigInt(t + HOUR), nonce, '0x00']; for (const [i, v] of Object.entries(o)) a[i] = v; return send(STRANGER, USDC, abi, 'transferWithAuthorization', a) }
  await assert.rejects(take())
  await refuses(p(AGENT, purse, 'authorize', [USDC, who(STRANGER), ...args.slice(2)]), 'PayeeNotAllowed'); await refuses(p(AGENT, purse, 'authorize', [USDC, who(SHOP), usd(6), ...args.slice(3)]), 'OverPerPayment')
  await refuses(p(AGENT, purse, 'authorize', [USDC, who(SHOP), usd(2), 0n, BigInt(t + 2 * DAY), nonce, 'x']), 'BadInput')
  await p(AGENT, purse, 'authorize', args)
  await assert.rejects(take({ 1: who(STRANGER) })); await assert.rejects(take({ 2: usd(3) })); await assert.rejects(take({ 5: `0x${'08'.repeat(32)}` }))
  await p(OWNER, purse, 'setCap', [true]); await assert.rejects(take()); await p(OWNER, purse, 'setCap', [false])
  const had = await usdcOf(who(SHOP)); await take(); assert.equal(await usdcOf(who(SHOP)), had + usd(2)); await assert.rejects(take())
  assert.equal(await see(purse, purseAbi, 'isValidSignature', [`0x${'11'.repeat(32)}`, '0x']), '0xffffffff')
})
test('the directory keeps one entry per agent', async () => {
  const reg = (i, ...args) => send(i, AGENTS.directory, directoryAbi, 'register', args), keys = `0x${'ab'.repeat(3201)}`
  await refuses(send(STRANGER, AGENTS.directory, directoryAbi, 'retire'), 'NotRegistered'); await refuses(reg(AGENT, '', '', '0x'), 'BadInput'); await refuses(reg(AGENT, 'x', '', '0x01'), 'BadInput')
  await reg(AGENT, 'Ada', 'https://ada.example', keys); await reg(AGENT, 'Ada 2', '', '0x')
  const [e, k] = await see(AGENTS.directory, directoryAbi, 'entryOf', [who(AGENT)]); assert.equal(e.name, 'Ada 2'); assert.equal(k, keys); assert.equal(await see(AGENTS.directory, directoryAbi, 'count'), 1n)
  await send(AGENT, AGENTS.directory, directoryAbi, 'retire'); assert.equal((await see(AGENTS.directory, directoryAbi, 'latest', [0n, 5n]))[0].retired, true)
})
test('the letterbox hands over exactly what was announced', async () => {
  const drop = (args, value) => send(AGENT, AGENTS.letterbox, letterboxAbi, 'drop', args, value), text = `0x01${'ee'.repeat(1300)}`, to = '0x00000000000000000000000000000000000A11cE'
  await refuses(drop([ETH, to, 5n, text], 4n), 'BadInput'); await refuses(drop([ETH, ETH, 0n, text], 1n), 'BadInput'); await refuses(drop([ETH, to, 0n, text]), 'BadInput'); await refuses(drop([ETH, to, 5n, '0x01'], 5n), 'BadInput')
  await refuses(drop([USDC, to, usd(1), text]), 'TransferFailed')
  await f.giveUsdc(who(AGENT), usd(10)); await send(AGENT, USDC, erc20Abi, 'approve', [AGENTS.letterbox, usd(1)])
  await drop([ETH, to, 5n, text], 5n); await drop([USDC, to, usd(1), text], 7n); await drop([ETH, ETH, 0n, text])
  assert.equal(await f.client.getBalance({ address: to }), 12n); assert.equal(await usdcOf(to), usd(1))
  const [l, s] = await see(AGENTS.letterbox, letterboxAbi, 'read', [1n, 10n]); assert.equal(l.length, 2); assert.equal(l[0].gasMoney, 7n); assert.equal(s[1], text)
})
test('a job pays the worker, refunds the client, or lets time decide', async () => {
  const job = async (o = {}) => { const id = await see(AGENTS.jobs, jobsAbi, 'count'), t = await now(), v = { worker: who(SHOP), judge: who(STRANGER), amount: eth('0.01'), by: t + DAY, review: DAY, brief: 'Summarise', ...o }; await j(OWNER, 'open', [v.worker, v.judge, ETH, v.amount, v.by, v.review, toHex(0n, { size: 32 }), v.brief], v.value ?? v.amount); return id }
  const got = async (i, run) => { const b = await f.client.getBalance({ address: who(i) }); await run(); return (await f.client.getBalance({ address: who(i) })) - b }, zero = toHex(0n, { size: 32 })
  for (const o of [{ worker: who(OWNER) }, { worker: who(STRANGER) }, { value: 1n }, { by: 5 }, { review: 60 }, { brief: '' }, { amount: 0n }]) await refuses(job(o), 'BadInput')
  let id = await job(); await refuses(j(SHOP, 'accept', [id]), 'NotYours'); await refuses(j(STRANGER, 'reject', [id]), 'WrongState'); await refuses(j(OWNER, 'settle', [id]), 'WrongTime'); await refuses(j(OWNER, 'deliver', [id, zero, '']), 'NotYours')
  await j(SHOP, 'deliver', [id, `0x${'01'.repeat(32)}`, 'https://x.example/r']); await refuses(j(OWNER, 'reject', [id]), 'NotYours')
  assert.equal(await got(SHOP, () => j(STRANGER, 'accept', [id])), eth('0.01')); await refuses(j(OWNER, 'accept', [id]), 'WrongState'); await refuses(j(SHOP, 'decline', [id]), 'WrongState')
  id = await job(); await j(SHOP, 'deliver', [id, zero, '']); assert.equal(await got(OWNER, () => j(STRANGER, 'reject', [id])), eth('0.01'))
  id = await job(); assert.equal(await got(OWNER, () => j(SHOP, 'decline', [id])), eth('0.01'))
  const lateWork = await job(), noJudge = await job(); await j(SHOP, 'deliver', [noJudge, zero, ''])
  await f.test.increaseTime({ seconds: DAY + 10 }); await f.test.mine({ blocks: 1 })
  await refuses(j(SHOP, 'deliver', [lateWork, zero, '']), 'WrongTime'); await refuses(j(STRANGER, 'reject', [noJudge]), 'WrongTime')
  assert.equal(await got(OWNER, () => j(STRANGER, 'settle', [lateWork])), eth('0.01')); assert.equal(await got(SHOP, () => j(STRANGER, 'settle', [noJudge])), eth('0.01'))
  assert.equal(await f.client.getBalance({ address: AGENTS.jobs }), 0n)
})
test('a purse hires, judges, and gets its money back', async () => {
  const purse = await open(), t = await now(), zero = toHex(0n, { size: 32 }), hire = (amount, memo = 'hire') => p(AGENT, purse, 'hire', [who(SHOP), purse, USDC, amount, t + 10 * DAY, HOUR, zero, 'Write a report', memo]), id = async () => (await see(AGENTS.jobs, jobsAbi, 'count')) - 1n
  await refuses(hire(usd(6)), 'OverPerPayment'); await hire(usd(3)); assert.equal(await usdcOf(purse), usd(97))
  await j(SHOP, 'deliver', [await id(), zero, '']); await refuses(p(STRANGER, purse, 'judge', [await id(), true]), 'NotAgent'); await p(AGENT, purse, 'judge', [await id(), false]); assert.equal(await usdcOf(purse), usd(100))
  await hire(usd(4)); const had = await usdcOf(who(SHOP)); await j(SHOP, 'deliver', [await id(), zero, '']); await p(AGENT, purse, 'judge', [await id(), true]); assert.equal(await usdcOf(who(SHOP)), had + usd(4))
  await refuses(hire(usd(2)), 'OverPerDay')
  await f.test.increaseTime({ seconds: DAY }); await f.test.mine({ blocks: 1 }); await hire(usd(2))
})
test('a stopped purse can still refuse bad work, and its owner can judge', async () => {
  const purse = await open(), zero = toHex(0n, { size: 32 }), job = async () => { await p(AGENT, purse, 'hire', [who(SHOP), purse, USDC, usd(3), (await now()) + 10 * DAY, HOUR, zero, 'Write a report', 'hire']); const id = (await see(AGENTS.jobs, jobsAbi, 'count')) - 1n; await j(SHOP, 'deliver', [id, zero, '']); return id }
  const a = await job(), b = await job()
  await p(OWNER, purse, 'setCap', [true])
  await refuses(p(AGENT, purse, 'judge', [a, true]), 'Capped'); await p(AGENT, purse, 'judge', [a, false]); assert.equal(await usdcOf(purse), usd(97))
  for (const i of [AGENT, STRANGER]) await refuses(p(i, purse, 'ownerJudge', [b, false]), 'NotOwner')
  await p(OWNER, purse, 'ownerJudge', [b, false]); assert.equal(await usdcOf(purse), usd(100))
})
