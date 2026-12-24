import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { setup, eth } from './helpers.mjs'
import { COINS, account } from '../scripts/fork.mjs'
import { hubAbi, penAbi } from '../shared/ink.js'
let t
before(async () => { t = await setup(8613) })
after(() => t.stop())
test('cap on stops the writer, and the owner takes everything back', async () => {
  const pen = await t.open()
  await t.buy(pen, 'HKT', eth('0.01'))
  await t.call(t.owner, pen, 'capAndEmpty', [account(0).address])
  assert.equal((await t.snap(pen)).ethBalance, 0n)
  const { held } = (await t.snap(pen)).coins[0]
  await t.refuses(t.sell(pen, 'HKT', held), 'Capped')
  await t.refuses(t.buy(pen, 'HKT', eth('0.01')), 'Capped')
  await t.call(t.owner, pen, 'withdrawCoin', [COINS.HKT[0], held, account(0).address])
  const s = await t.snap(pen)
  assert.equal(s.coins[0].held, 0n); assert.equal(s.coins[0].cost, 0n)
})
test('an expired pen refuses the writer; the owner still sells and withdraws', async () => {
  const pen = await t.open({ expiry: Number(await t.now()) + 3600 })
  await t.buy(pen, 'HKT', eth('0.01'))
  await t.test.increaseTime({ seconds: 4000 }); await t.test.mine({ blocks: 1 })
  const { held } = (await t.snap(pen)).coins[0]
  await t.refuses(t.sell(pen, 'HKT', held), 'Expired')
  await t.sell(pen, 'HKT', held, { from: t.owner })
  await t.call(t.owner, pen, 'withdraw', [(await t.snap(pen)).ethBalance, account(0).address])
})
test('bad settings and unknown coins are refused', async () => {
  await t.refuses(t.open({ perBuy: eth('0.06') }), 'BadLimits')
  await t.refuses(t.open({ maxSaleLossBps: 10001 }), 'BadLimits')
  const pen = await t.open()
  await t.refuses(t.call(t.owner, pen, 'listCoin', ['0x4200000000000000000000000000000000000006', COINS.HKT[1]]), 'NotAHookitCoin')
  await t.refuses(t.send(t.owner, { address: t.hub, abi: hubAbi, functionName: 'openPen', args: [{ ...(await t.bare()), writer: account(0).address }] }), 'BadInput')
})
test('nobody can open a pen twice or use the template', async () => {
  const pen = await t.open(), template = await t.client.readContract({ address: t.hub, abi: hubAbi, functionName: 'template' })
  for (const a of [pen, template]) await t.refuses(t.call(t.stranger, a, 'open', [account(2).address, await t.bare()]), 'OnlyHub')
})
test('coins sent in without a purchase carry no cost', async () => {
  const a = await t.open(), b = await t.open()
  await t.buy(a, 'HKT', eth('0.01'))
  const { held } = (await t.snap(a)).coins[0]
  await t.call(t.owner, a, 'withdrawCoin', [COINS.HKT[0], held, account(0).address])
  await t.send(t.owner, { address: COINS.HKT[0], abi: [{ type: 'function', name: 'transfer', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }] }], functionName: 'transfer', args: [b, held] })
  await t.sell(b, 'HKT', held)
  const s = await t.snap(b)
  assert.equal(s.booked, s.totalSold); assert.ok(s.booked > 0n)
})
