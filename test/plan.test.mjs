import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decide, readPlan } from '../agent/plan.mjs'
const [rule] = readPlan({ coins: [{ coin: 'X', buyEth: '0.01', every: '6h', takeProfitPct: 40, stopLossPct: 20 }] })
const at = (o) => decide(rule, { held: 100n, cost: 1000n, worth: 1000n, lastBuyAt: 1000, now: 1001, ...o })
test('waits, buys on time, and exits first', () => {
  assert.equal(at({}), null)
  assert.equal(at({ now: 1000 + 6 * 3600 }).side, 'buy')
  assert.match(at({ worth: 800n }).reason, /Stop loss/)
  assert.match(at({ worth: 1400n, now: 9e9 }).reason, /Take profit/)
  assert.equal(at({ worth: 801n }), null)
  assert.equal(at({ worth: null }), null)
})
test('refuses unclear plans', () => {
  assert.throws(() => readPlan({}), /coins/); assert.throws(() => readPlan({ coins: [{ coin: 'X', buyEth: '1', every: 'often' }] }), /every/); assert.throws(() => readPlan({ coins: [{ coin: 'X', stopLossPct: -5 }] }), /above 0/)
})
