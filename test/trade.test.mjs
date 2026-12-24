import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { setup, eth } from './helpers.mjs'
import { penAbi, hubAbi, readLines } from '../shared/ink.js'
import { COINS, account } from '../scripts/fork.mjs'
let t
before(async () => { t = await setup(8611) })
after(() => t.stop())
for (const name of Object.keys(COINS)) {
  test(`${name}: buys and sells the real coin and books the result`, async () => {
    const pen = await t.open()
    await t.buy(pen, name, eth('0.01'), { note: 'volume is rising' })
    let s = await t.snap(pen)
    const c = s.coins.find((x) => x.coin === COINS[name][0])
    assert.equal(s.ethBalance, eth('0.99'))
    assert.equal(s.leftToday, eth('0.04'))
    assert.ok(c.held > 0n); assert.equal(c.cost, eth('0.01')); assert.ok(c.balance >= c.held)
    const half = c.held / 2n
    await t.sell(pen, name, half)
    s = await t.snap(pen)
    const afterHalf = s.coins.find((x) => x.coin === COINS[name][0])
    assert.ok(afterHalf.cost >= eth('0.005') && afterHalf.cost <= eth('0.005') + 2n)
    await t.sell(pen, name, afterHalf.held)
    s = await t.snap(pen)
    assert.equal(s.coins.find((x) => x.coin === COINS[name][0]).cost, 0n)
    assert.equal(s.booked, s.totalSold - s.totalBought)
    assert.equal(s.ethBalance, eth('1') + s.booked)
    assert.ok(s.booked < 0n && s.booked > -eth('0.002'), `round trip cost ${s.booked}`)
    const lines = await readLines(t.client, pen)
    assert.equal(lines.length, 3); assert.equal(lines[2].note, 'volume is rising'); assert.equal(lines[0].kind, 1)
  })
}
test('the hub finds pens by owner and by writer', async () => {
  const pen = await t.open()
  const read = (functionName, args) => t.client.readContract({ address: t.hub, abi: hubAbi, functionName, args })
  assert.equal((await read('pensOf', [account(0).address])).at(-1), pen)
  assert.equal((await read('pensWrittenBy', [account(1).address])).at(-1), pen)
  assert.equal((await read('latest', [0n, 1n]))[0], pen)
  assert.equal((await readLines(t.client, pen, 5)).length, 0)
})
