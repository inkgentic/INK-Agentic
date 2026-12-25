import { test } from 'node:test'
import assert from 'node:assert/strict'
import { usualPlans } from '../shared/testplan.js'
import { backtest, decide, position, readPlan, rebalance, shares } from '../shared/strategy.js'
const one = (o) => readPlan({ coins: [{ coin: 'X', ...o }] }).rules[0]
const rule = one({ buyEth: '0.01', every: '6h', takeProfitPct: 40, stopLossPct: 20 })
const at = (o, r = rule) => decide(r, { held: 100n, cost: 1000n, worth: 1000n, lastBuyAt: 1000, now: 1001, ...o })
test('waits, buys on time, and exits first', () => {
  assert.equal(at({}), null)
  assert.equal(at({ now: 1000 + 6 * 3600 }).side, 'buy')
  assert.match(at({ worth: 800n }).reason, /Stop loss/)
  assert.match(at({ worth: 1400n, now: 9e9 }).reason, /Take profit/)
  assert.equal(at({ worth: 801n }), null)
  assert.equal(at({ worth: null }), null)
})
test('refuses unclear plans and words it does not know', () => {
  const bad = (json, re) => assert.throws(() => readPlan(json), re)
  bad({}, /exactly one/); bad(null, /not filled/); bad({ coins: [] }, /"coins" list/)
  bad({ coins: [{ coin: 'X', buyEth: '1', every: 'often' }] }, /every/); bad({ coins: [{ coin: 'X', stopLossPct: -5 }] }, /above 0/)
  bad({ coins: [{ coin: 'X', stopLoss: 5 }] }, /"stopLoss" is not/); bad({ coins: [{ coin: 'X', buyEth: '1' }] }, /when to buy/); bad({ coins: [{ coin: 'X', every: '1d' }] }, /buyEth/)
  bad({ coins: [{ coin: 'X', buyEth: '1', every: '1d', dip: { pct: 5, hours: 5 } }] }, /one way to buy/); bad({ coins: [{ coin: 'X', buyEth: '-1', every: '1d' }] }, /above 0/)
  bad({ coins: [{ coin: 'X', stopLossPct: 5 }, { coin: 'x', stopLossPct: 5 }] }, /once/); bad({ coins: [{ coin: 'X', buyEth: '1', trend: { fast: 9, slow: 3 } }] }, /shorter/)
  bad({ target: { weights: { X: 70, Y: 40 } } }, /more than 100/); bad({ copy: { pen: '0x1', buyEth: '1' } }, /address/); bad({ ai: { goal: 'x' } }, /goal/); bad({ ai: { goal: 'long enough goal', every: '1m' } }, /5m/)
  bad({ coins: [{ coin: 'X', stopLossPct: 5 }], target: { weights: { X: 5 } } }, /exactly one/)
})
test('trend: buys only at the crossing, leaves when it ends, and waits an hour after a trade', () => {
  const r = one({ buyEth: '0.01', trend: { fast: 2, slow: 4 } }), now = 1e6, flat = { held: 0n, cost: 0n, worth: 0n, now, lastTradeAt: 0, price: 1 }
  const cross = [5, 4, 3, 2, 1, 9]
  assert.match(decide(r, { ...flat, closes: cross }).reason, /Trend started/)
  assert.equal(decide(r, { ...flat, closes: cross, lastTradeAt: now - 60 }), null)
  assert.equal(decide(r, { ...flat, closes: [1, 2, 3, 4, 5, 6] }), null, 'already rising: no late entry')
  assert.equal(decide(r, { ...flat, closes: [1, 9] }), null, 'too little history')
  assert.match(decide(r, { ...flat, held: 5n, cost: 5n, worth: 5n, closes: [6, 5, 4, 3, 2, 1] }).reason, /Trend ended/)
})
test('dip, grid and trailing stop', () => {
  const dip = one({ buyEth: '0.01', dip: { pct: 20, hours: 3 } }), flat = { held: 0, cost: 0, worth: 0, now: 1e6, lastTradeAt: 0 }
  assert.match(decide(dip, { ...flat, closes: [99, 10, 10, 8], price: 8 }).reason, /Dip: 20%/); assert.equal(decide(dip, { ...flat, closes: [10, 10, 9], price: 9 }), null)
  const grid = one({ buyEth: '0.01', grid: { stepPct: 10, levels: 2 } }), g = (o) => decide(grid, { held: 10, cost: 10, worth: 10, now: 1, price: 1, lots: 1, lastTradePrice: 1, ...o })
  assert.match(decide(grid, { ...flat, price: 1, lots: 0, lastTradePrice: null }).reason, /first step/)
  assert.equal(g({}), null); assert.equal(g({ price: 0.9 }).side, 'buy'); assert.equal(g({ price: 0.9, lots: 2 }), null)
  assert.deepEqual([g({ worth: 11 }).amount, g({ worth: 11, lots: 2 }).amount], ['all', '50%'])
  const trail = one({ trailingStopPct: 10 })
  assert.match(decide(trail, { held: 1, cost: 1, worth: 2, now: 1, price: 1.79, peak: 2 }).reason, /Trailing stop/); assert.equal(decide(trail, { held: 1, cost: 1, worth: 2, now: 1, price: 1.81, peak: 2 }), null)
})
test('a position is read back from the ledger', () => {
  const buy = (at, c, e) => ({ kind: 0, at, coinAmount: c, ethAmount: e }), sell = (at, c, e) => ({ kind: 1, at, coinAmount: c, ethAmount: e })
  assert.deepEqual(position([]), { lots: 0, openedAt: null, lastBuyAt: 0, lastTradeAt: 0, lastTradePrice: null })
  assert.deepEqual(position([buy(1, 10n, 20n), buy(2, 10n, 10n), sell(3, 10n, 30n)]), { lots: 1, openedAt: 1, lastBuyAt: 2, lastTradeAt: 3, lastTradePrice: 3 })
  assert.equal(position([buy(1, 10n, 20n), sell(3, 10n, 30n)]).openedAt, null); assert.equal(position([buy(1, 10n, 20n), sell(3, 10n, 30n), buy(9, 1n, 1n)]).openedAt, 9)
})
test('rebalancing picks the largest gap and stays inside the limits', () => {
  const t = readPlan({ target: { weights: { A: 50, B: 20 }, driftPct: 5 } }).target, coins = (a, b) => [{ coin: '0xa', symbol: 'A', worth: a }, { coin: '0xb', symbol: 'B', worth: b }]
  assert.deepEqual([rebalance(t, { eth: 10, most: 1, coins: coins(0, 0) })].map((x) => [x.side, x.coin, x.amount]), [['buy', '0xa', '1.00000000']])
  const s = rebalance(t, { eth: 0, most: 1, coins: coins(8, 2) }); assert.deepEqual([s.side, s.coin, s.amount], ['sell', '0xa', '37.5%'])
  assert.equal(rebalance(t, { eth: 3, most: 1, coins: coins(5, 2) }), null); assert.equal(rebalance(t, { eth: 0, most: 1, coins: coins(0, 0) }), null)
})
test('how much of its coins a copied pen sold', () => {
  const l = (kind, coin, coinAmount) => ({ kind, coin, coinAmount })
  assert.deepEqual(shares([l(0, 'a', 10n), l(0, 'b', 4n), l(1, 'a', 5n), l(1, 'a', 5n), l(2, 'b', 1n)]).map((x) => x.share), [null, null, 0.5, 1, 0.25])
})
const T0 = 20_000 * 86400, series = (closes, opens = closes) => closes.map((c, i) => ({ t: T0 + 3600 * (i + 1), o: opens[i], h: c, l: c, c }))
test('the test on old prices trades at the next hour’s opening price, pays the cost, and cannot see the future', () => {
  const plan = readPlan({ coins: [{ coin: 'X', buyEth: '0.1', every: '7d', takeProfitPct: 50 }] })
  const r = backtest(plan, { X: series([1, 1, 2, 1, 1], [1, 1, 1, 1.8, 1]) }, { eth: 1, costPct: { X: 10 } })
  assert.deepEqual(r.trades.map((t) => [t.side, t.t]), [['buy', T0 + 7200], ['sell', T0 + 14400]])
  // 0.1 ETH buys 0.09 coins at 1; they sell at 1.8 less 10%
  assert.ok(Math.abs(r.trades[1].eth - 0.09 * 1.8 * 0.9) < 1e-12); assert.ok(Math.abs(r.endEth - (0.9 + 0.1458)) < 1e-12); assert.ok(Math.abs(r.booked - 0.0458) < 1e-12)
  const longer = [1, 1, 2, 1, 1, 50, 60, 70], early = backtest(plan, { X: series(longer) }, { eth: 1 }).trades.filter((t) => t.t <= T0 + 5 * 3600), alone = backtest(plan, { X: series(longer.slice(0, 5)) }, { eth: 1 }).trades
  assert.deepEqual(alone, early, 'later prices must not change earlier trades')
})
test('the test applies the pen’s limits and counts what they refuse', () => {
  const plan = readPlan({ coins: [{ coin: 'X', buyEth: '0.1', every: '1h' }] }), X = series(Array(30).fill(1)), run = (limits, eth = 100) => backtest(plan, { X }, { eth, costPct: { X: 0 }, limits })
  assert.equal(run({ perBuy: 0.05 }).buys, 0); assert.equal(run({ perBuy: 0.05 }).refused.OverPerBuy, 29)
  assert.equal(run({ perDay: 0.3 }).buys, 6); assert.equal(run({}, 0.25).refused.NotEnoughEth, 27)
  const crash = backtest(readPlan({ coins: [{ coin: 'X', buyEth: '0.1', every: '1h', stopLossPct: 10 }] }), { X: series([1, 1, 1, 0.2, 0.2, 0.2, 0.2]) }, { eth: 1, costPct: { X: 0 }, limits: { maxLoss: 0.1 } })
  assert.equal(crash.sales, 1); assert.ok(crash.refused.LossLimitReached > 0)
  assert.throws(() => backtest(readPlan({ ai: { goal: 'buy low and sell high' } }), {}), /fixed rules/)
})
test('the brakes read losses and shares from the ledger', async () => {
  const { brake, backtest: past, readPlan: read } = await import('../shared/strategy.js')
  const plan = read({ coins: [{ coin: 'A', buyEth: '0.01', every: '1h', stopLossPct: 1 }], maxSharePct: 40, pauseAfterLosses: { count: 2, hours: 24 } }), H = 3600
  const loss = (at) => ({ at, result: -1 }), win = (at) => ({ at, result: 1 }), v = { now: 10 * H, worth: 0, total: 1, spend: 0.1 }
  assert.equal(brake(plan, { ...v, sales: [loss(H)] }), null); assert.equal(brake(plan, { ...v, sales: [loss(H), win(2 * H), loss(3 * H)] }), null)
  assert.equal(brake(plan, { ...v, sales: [win(0), loss(H), loss(2 * H)] }).name, 'PauseAfterLosses'); assert.equal(brake(plan, { ...v, now: 26 * H, sales: [loss(H), loss(2 * H)] }), null)
  assert.equal(brake(plan, { ...v, sales: [], worth: 0.31 }).name, 'OverShare'); assert.equal(brake(plan, { ...v, sales: [], worth: 0.29 }), null)
  for (const bad of [{ maxSharePct: 0 }, { pauseAfterLosses: { count: 2 } }, { pauseAfterLosses: { count: 0, hours: 1 } }, { pauseAfterLoses: {} }]) assert.throws(() => read({ coins: [{ coin: 'A' }], ...bad }))
  const falling = Array.from({ length: 100 }, (_, i) => ({ t: i * H, o: 1 - i * 0.008, h: 1, l: 0, c: 1 - (i + 1) * 0.008 })), run = (p) => past(read(p), { A: falling }, { eth: 1 })
  const base = { coins: [{ coin: 'A', buyEth: '0.01', every: '1h', stopLossPct: 1 }] }, free = run(base), held = run({ ...base, pauseAfterLosses: { count: 2, hours: 24 } })
  assert.ok(held.buys < free.buys / 3, `${held.buys} of ${free.buys}`); assert.ok(held.refused.PauseAfterLosses > 0); assert.ok(run({ ...base, maxSharePct: 1 }).buys === 1)
})
test('a report is safe to open in a spreadsheet', async () => {
  const { toCsv } = await import('../agent/report.mjs'), row = { at: 'x', book: 'pen', did: 'sold', amount: '1', unit: '=HYPERLINK("a")', eth: '1', resultEth: '-0.5', with: '0x', reason: 'a, "b"' }
  assert.equal(toCsv([row]).split('\n')[1], `x,pen,sold,1,"'=HYPERLINK(""a"")",1,-0.5,0x,"a, ""b"""`)
})
test('a price limit buys at or under it, and a total stops the buying for good', () => {
  const r = one({ buyEth: '0.01', limitEth: '0.0000012', maxTotalEth: '0.02' }), v = (o) => decide(r, { held: 0, cost: 0, worth: 0, now: 1e6, lastTradeAt: 0, price: 0.0000012, spentEth: 0, ...o })
  assert.match(v({}).reason, /Price limit/); assert.equal(v({ price: 0.0000013 }), null); assert.equal(v({ price: 0 }), null); assert.equal(v({ held: 5 }), null); assert.equal(v({ lastTradeAt: 1e6 - 60 }), null)
  assert.equal(v({ spentEth: 0.01 }).side, 'buy'); assert.equal(v({ spentEth: 0.011 }), null); assert.equal(v({ spentEth: 0.02 }), null)
  assert.equal(decide(one({ buyEth: '0.01', every: '1d', maxTotalEth: '0.01', stopLossPct: 10 }), { held: 1, cost: 10, worth: 5, now: 1e6, lastBuyAt: 0, spentEth: 0.01 }).side, 'sell', 'selling goes on')
  const bad = (o, re) => assert.throws(() => one(o), re); bad({ buyEth: '0.01', limitEth: '1e-6' }, /written out/); bad({ buyEth: '0.01', limitEth: '0' }, /written out/); bad({ buyEth: '0.01', limitEth: '1', every: '1d' }, /one way to buy/); bad({ stopLossPct: 5, maxTotalEth: '1' }, /rule that buys/); bad({ buyEth: '0.01', every: '1d', maxTotalEth: '0.005' }, /smaller than one buy/)
  const run = backtest(readPlan({ coins: [{ coin: 'X', buyEth: '0.01', every: '1h', maxTotalEth: '0.03' }] }), { X: series(Array(48).fill(1)) }, { eth: 1 }); assert.equal(run.buys, 3)
})
test('the usual plans are all valid, for a calm coin and a wild one', () => {
  for (const move of [0, 4.4, 28, 300]) { const l = usualPlans('HKT', 0.01, move); assert.equal(l.length, 8); assert.equal(new Set(l.map((x) => x.name)).size, 8); for (const x of l) assert.equal(readPlan(x.plan).rules[0].coin, 'HKT') }
})
