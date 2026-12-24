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
/** The numbers without the long lists, for text answers. */
export function summary(r) {
  const { curve, trades, from, to, ...rest } = r, n = (x) => Number(x.toPrecision(5))
  return {
    from: new Date(from * 1000).toISOString(), to: new Date(to * 1000).toISOString(), ...Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, typeof v === 'number' ? n(v) : v])),
    lastTrades: trades.slice(-10).map((t) => ({ at: new Date(t.t * 1000).toISOString(), side: t.side, coin: t.coin, eth: n(t.eth), resultEth: n(t.result), reason: t.reason })),
    note: 'Past prices say little about later ones. The test decides once an hour, uses today’s trading cost for every past trade, and assumes your trades do not move the price.',
  }
}
