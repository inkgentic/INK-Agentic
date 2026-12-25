// Runs a plan over past prices with what a trade costs right now. The same code in the browser, CLI, desk and MCP.
import { parseEther } from 'viem'
import { roundTrip } from './ink.js'
import { PlanError, backtest, readPlan } from './strategy.js'

/**
 * find: (symbol or address) => coin of the coin list. prices: (address, hours) => hourly candles.
 * limits are numbers in ETH: perBuy, perDay, maxLoss, and maxSaleLossPct.
 */
export async function testPlan({ client, plan: json, find, prices, days = 30, eth = 0.1, limits = {} }) {
  const plan = readPlan(json)
  if (plan.kind === 'copy' || plan.kind === 'ai') throw new PlanError('Only plans with fixed rules can be tested on past prices.')
  if (!(days >= 2 && days <= 80)) throw new PlanError('A test covers 2 to 80 days.')
  if (!(eth > 0 && eth <= 1000)) throw new PlanError('Start with an amount of ETH from 0 to 1,000.')
  const names = plan.kind === 'coins' ? plan.rules.map((r) => r.coin) : Object.keys(plan.target.weights)
  if (names.length > 8) throw new PlanError('A test can have at most 8 coins.')
  const series = {}, costPct = {}, coins = []
  await Promise.all(names.map(async (name) => {
    const c = await find(name), rule = plan.rules?.find((r) => r.coin === name)
    const size = parseEther(String(rule?.buyEth ?? Math.min(limits.perBuy ?? 0.01, 0.01)))
    const [list, trip] = await Promise.all([prices(c.address, days * 24), roundTrip(client, { ...c, coin: c.address }, size)])
    if (list.length < 24) throw new PlanError(`${c.symbol} has less than a day of prices.`)
    series[name] = list
    costPct[name] = (1 - Math.sqrt(Math.min(1, trip.kept))) * 100
    coins.push({ name, symbol: c.symbol, address: c.address, roundTripCostPct: (1 - trip.kept) * 100 })
  }))
  return { ...backtest(plan, series, { eth, costPct, limits }), coins }
}
/** The usual ways to buy one coin, each with the same size of buy. Steps follow from how much the coin moves in a day. */
export function usualPlans(coin, buyEth, dayMovePct) {
  const step = Math.min(30, Math.max(3, Math.round(dayMovePct))), c = (x) => ({ coins: [{ coin, buyEth: String(buyEth), ...x }] })
  return [
    ['Buy every day', c({ every: '1d' })], ['Buy every day, take profit', c({ every: '1d', takeProfitPct: step * 2 })],
    ['Fast trend, 6 and 24 hours', c({ trend: { fast: 6, slow: 24 } })], ['Slow trend, 24 and 96 hours', c({ trend: { fast: 24, slow: 96 } })],
    ['Small dip', c({ dip: { pct: step, hours: 24 }, takeProfitPct: step, stopLossPct: step * 2 })], ['Deep dip', c({ dip: { pct: Math.min(60, step * 2), hours: 48 }, takeProfitPct: step * 2, stopLossPct: step * 2 })],
    ['Narrow grid', c({ grid: { stepPct: step, levels: 5 } })], ['Wide grid', c({ grid: { stepPct: Math.min(60, step * 2), levels: 5 } })],
  ].map(([name, plan]) => ({ name, plan }))
}
/**
 * All the usual plans on one coin over the same old prices, and again on each half of the time: a plan that only won
 * in one half was probably lucky. Each starts with enough ETH for ten buys, so the results can be compared.
 */
export async function racePlans({ client, coin, find, prices, days = 30, buyEth = 0.01 }) {
  if (!(days >= 8 && days <= 80)) throw new PlanError('A comparison covers 8 to 80 days.')
  if (!(buyEth >= 0.0001 && buyEth <= 10)) throw new PlanError('One buy is from 0.0001 to 10 ETH.')
  const c = await find(coin), [list, trip] = await Promise.all([prices(c.address, days * 24), roundTrip(client, { ...c, coin: c.address }, parseEther(String(buyEth)))])
  if (list.length < 192) throw new PlanError(`${c.symbol} has less than eight days of prices.`)
  const costPct = (1 - Math.sqrt(Math.min(1, trip.kept))) * 100, half = Math.floor(list.length / 2), moves = []
  for (let i = 24; i < list.length; i += 24) moves.push(Math.abs(list[i].c / list[i - 24].c - 1) * 100)
  const move = moves.sort((a, b) => a - b)[Math.floor(moves.length / 2)], eth = buyEth * 10
  const run = (json, part) => { const plan = readPlan(json), k = plan.rules[0].coin; return backtest(plan, { [k]: part }, { eth, costPct: { [k]: costPct } }) }
  const rows = usualPlans(coin, buyEth, move).map(({ name, plan }) => {
    const all = run(plan, list), [first, second] = [list.slice(0, half), list.slice(half)].map((p) => run(plan, p))
    return { name, plan, resultPct: all.resultPct, firstHalfPct: first.resultPct, secondHalfPct: second.resultPct, worstDropPct: all.worstDropPct, trades: all.trades.length, gainedInBothHalves: first.resultPct > 0 && second.resultPct > 0 }
  }).sort((a, b) => b.resultPct - a.resultPct)
  const holding = (p) => ((p.at(-1).c / p[0].o) * (1 - costPct / 100) ** 2 - 1) * 100
  return { coin: c.symbol, address: c.address, days: Math.round(list.length / 24), from: list[0].t, to: list.at(-1).t, startEth: eth, buyEth, roundTripCostPct: (1 - trip.kept) * 100, usualDayMovePct: move, holding: { resultPct: holding(list), firstHalfPct: holding(list.slice(0, half)), secondHalfPct: holding(list.slice(half)) }, rows, note: 'The best of eight plans on old prices always looks good, and most of that is luck. Look for one that did all right in both halves, then try it with a practice pen. Holding buys with all the ETH at the start; the plans do not, so they win or lose less.' }
}
/** The numbers without the long lists, for text answers. */
export function summary(r) {
  const { curve, trades, from, to, ...rest } = r, n = (x) => Number(x.toPrecision(5))
  return {
    from: new Date(from * 1000).toISOString(), to: new Date(to * 1000).toISOString(), ...Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, typeof v === 'number' ? n(v) : v])),
    lastTrades: trades.slice(-10).map((t) => ({ at: new Date(t.t * 1000).toISOString(), side: t.side, coin: t.coin, eth: n(t.eth), resultEth: n(t.result), reason: t.reason })),
    note: 'Past prices say little about later ones. The test decides once an hour, uses today’s trading cost for every past trade, and assumes your trades do not move the price.',
  }
}
