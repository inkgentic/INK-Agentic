// A plan is a short JSON file. This runner follows it without any AI model: repeat buys, take profit, stop loss.
import { formatEther, parseEther } from 'viem'
import { readLines, quote } from '../shared/ink.js'
import { Plain, explain } from './core.mjs'

const UNIT = { m: 60, h: 3600, d: 86400 }
export function readPlan(json) {
  if (!Array.isArray(json?.coins) || !json.coins.length) throw new Plain('A plan needs a "coins" list.')
  return json.coins.map((c) => {
    const every = /^(\d+)([mhd])$/.exec(c.every ?? '')
    if (!c.coin) throw new Plain('Every entry needs a "coin".')
    if (c.buyEth && !every) throw new Plain(`${c.coin}: "every" must look like 30m, 6h or 1d.`)
    for (const k of ['takeProfitPct', 'stopLossPct']) if (c[k] !== undefined && !(c[k] > 0)) throw new Plain(`${c.coin}: ${k} must be above 0.`)
    return { ...c, seconds: every ? every[1] * UNIT[every[2]] : 0, buy: c.buyEth ? parseEther(String(c.buyEth)) : 0n }
  })
}

/** Pure: what should happen for one coin now? Exits come before buys. */
export function decide(rule, { held, cost, worth, lastBuyAt, now }) {
  if (held > 0n && cost > 0n && worth !== null) {
    const pct = Number(((worth - cost) * 10_000n) / cost) / 100
    if (rule.stopLossPct && pct <= -rule.stopLossPct) return { side: 'sell', amount: 'all', reason: `Stop loss: ${pct}% against cost, limit -${rule.stopLossPct}%` }
    if (rule.takeProfitPct && pct >= rule.takeProfitPct) return { side: 'sell', amount: 'all', reason: `Take profit: +${pct}% against cost, target +${rule.takeProfitPct}%` }
  }
  if (rule.buy > 0n && now - lastBuyAt >= rule.seconds) return { side: 'buy', amount: formatEther(rule.buy), reason: `Repeat buy: ${formatEther(rule.buy)} ETH every ${rule.every}` }
  return null
}

export async function step(agent, rules, { dryRun, log = console.log }) {
  const lines = await readLines(agent.client, agent.pen, 0, 200)
  for (const rule of rules) {
    try {
      const { coin } = await agent.find(rule.coin)
      const worth = coin.held > 0n ? await quote(agent.client, { ...coin, side: 'sell', amount: coin.held, hint: agent.pen }) : 0n
      const last = lines.find((l) => l.kind === 0 && l.coin === coin.coin)
      const todo = decide(rule, { held: coin.held, cost: coin.cost, worth, lastBuyAt: last ? Number(last.at) : 0, now: Math.floor(Date.now() / 1000) })
      if (!todo) { log(`${coin.symbol}: nothing to do`); continue }
      const done = await agent.trade(todo.side, { ...todo, coin: coin.coin, slippagePct: rule.slippagePct ?? 3, dryRun })
      log(`${coin.symbol}: ${todo.reason} -> ${done.sent ? done.tx : 'dry run, would be accepted'}`)
    } catch (e) { log(`${rule.coin}: ${explain(e)}`) }
  }
}
