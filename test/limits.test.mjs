import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { setup, eth } from './helpers.mjs'
import { COINS, account } from '../scripts/fork.mjs'
import { NO_KEY } from '../shared/quantum.js'
import { penAbi, hubAbi } from '../shared/ink.js'
let t
before(async () => { t = await setup(8612) })
after(() => t.stop())
test('only the writer buys, with a reason and a minimum', async () => {
  const pen = await t.open()
  await t.refuses(t.buy(pen, 'HKT', eth('0.01'), { from: t.stranger }), 'NotWriter')
  await t.refuses(t.buy(pen, 'HKT', eth('0.01'), { from: t.owner }), 'NotWriter')
  await t.refuses(t.buy(pen, 'HKT', eth('0.01'), { note: '' }), 'NeedsNote')
  await t.refuses(t.buy(pen, 'HKT', eth('0.01'), { note: 'x'.repeat(161) }), 'NeedsNote')
  await t.refuses(t.buy(pen, 'HKT', eth('0.01'), { min: 0n }), 'NeedsMinOut')
})
test('the writer cannot reach the money or the settings', async () => {
  const pen = await t.open()
  for (const [fn, args] of [['withdraw', [1n, account(1).address]], ['withdrawCoin', [COINS.HKT[0], 1n, account(1).address]], ['capAndEmpty', [account(1).address]], ['capOn', []], ['capOff', []], ['setOwnerKey', [NO_KEY]], ['setWriterKey', [NO_KEY]], ['setReaderKey', ['0x']], ['askUnlock', []], ['finishUnlock', []], ['asOwner', ['0x', 0n, '0x']], ['setLimits', [await t.limits()]], ['listCoin', COINS.LEWT], ['unlistCoin', [COINS.HKT[0]]]])
    await t.refuses(t.call(t.writer, pen, fn, args), 'NotOwner')
  await t.refuses(t.call(t.writer, pen, 'open', [account(1).address, await t.bare()]), 'OnlyHub')
})
test('a coin off the list cannot be bought but can still be sold', async () => {
  const pen = await t.open({}, ['HKT'])
  await t.refuses(t.buy(pen, 'LEWT', eth('0.01'), { min: 1n }), 'CoinNotListed')
  await t.buy(pen, 'HKT', eth('0.01'))
  await t.call(t.owner, pen, 'unlistCoin', [COINS.HKT[0]])
  await t.refuses(t.buy(pen, 'HKT', eth('0.01')), 'CoinNotListed')
  await t.sell(pen, 'HKT', (await t.snap(pen)).coins[0].held)
})
test('the writer cannot sell far below cost; the owner can', async () => {
  const pen = await t.open({ maxSaleLossBps: 0 })
  await t.buy(pen, 'HKT', eth('0.01'))
  const { held } = (await t.snap(pen)).coins[0]
  await t.refuses(t.sell(pen, 'HKT', held), 'SaleTooFarBelowCost')
  await t.refuses(t.sell(pen, 'HKT', held, { from: t.stranger }), 'NotWriter')
  await t.sell(pen, 'HKT', held, { from: t.owner, note: '' })
  const s = await t.snap(pen)
  assert.equal(s.booked, 0n, 'owner sales do not count for the writer'); assert.equal(s.coins[0].held, 0n)
})
test('buying stops at the loss limit', async () => {
  const pen = await t.open({ maxLoss: 1n })
  await t.buy(pen, 'HKT', eth('0.01'))
  await t.sell(pen, 'HKT', (await t.snap(pen)).coins[0].held)
  await t.refuses(t.buy(pen, 'HKT', eth('0.01')), 'LossLimitReached')
})
// Last on purpose: a day later Hookit's hooks pay their airdrops, which is slow on a fork.
test('per buy and per day limits hold, and the day resets', async () => {
  const pen = await t.open()
  await t.refuses(t.buy(pen, 'HKT', eth('0.0201')), 'OverPerBuy')
  await t.buy(pen, 'HKT', eth('0.02')); await t.buy(pen, 'HKT', eth('0.02'))
  await t.refuses(t.buy(pen, 'HKT', eth('0.02')), 'OverPerDay')
  await t.buy(pen, 'HKT', eth('0.01'))
  await t.test.increaseTime({ seconds: 86400 }); await t.test.mine({ blocks: 1 })
  assert.equal((await t.snap(pen)).leftToday, eth('0.05'))
  await t.buy(pen, 'HKT', eth('0.02'))
})
