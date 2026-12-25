// Plans: fixed rules an agent follows. Everything here is pure, so the browser, the test over past prices
// and the live runner all use the same decisions.
const UNIT = { m: 60, h: 3600, d: 86400 }
const HOUR = 3600
export class PlanError extends Error {}
const fail = (text) => { throw new PlanError(text) }
const span = (text, what) => { const m = /^(\d+)([mhd])$/.exec(text ?? ''); if (!m || !+m[1]) fail(`${what}: "every" must look like 30m, 6h or 1d.`); return m[1] * UNIT[m[2]] }
const between = (x, lo, hi, what) => { if (typeof x !== 'number' || !(x >= lo && x <= hi)) fail(`${what} must be a number from ${lo} to ${hi}.`); return x }
const amount = (x, what) => { if (!/^\d*\.?\d{1,18}$/.test(String(x)) || !(Number(x) > 0)) fail(`${what} must be an amount of ETH above 0, such as 0.002.`); return String(x) }
const only = (o, keys, what) => { if (!o || typeof o !== 'object' || Array.isArray(o)) fail(`${what} is not filled in correctly.`); for (const k of Object.keys(o)) if (!keys.includes(k)) fail(`${what}: "${k}" is not something a plan knows.`) }

const ENTRIES = ['every', 'trend', 'grid', 'dip', 'limitEth']
/** Checks a plan and fills in what may be left out. A word it does not know is an error, not ignored. */
export function readPlan(json) {
  only(json, ['coins', 'target', 'copy', 'ai', 'maxBuysPerDay', 'maxSharePct', 'pauseAfterLosses'], 'The plan')
  const kinds = ['coins', 'target', 'copy', 'ai'].filter((k) => json[k] !== undefined)
  if (kinds.length !== 1) fail('A plan needs exactly one of "coins", "target", "copy" or "ai".')
  const plan = { kind: kinds[0], maxBuysPerDay: json.maxBuysPerDay === undefined ? 24 : between(json.maxBuysPerDay, 1, 1000, 'maxBuysPerDay') }
  if (json.maxSharePct !== undefined) plan.maxSharePct = between(json.maxSharePct, 1, 100, 'maxSharePct')
  if (json.pauseAfterLosses !== undefined) {
    only(json.pauseAfterLosses, ['count', 'hours'], 'pauseAfterLosses')
    plan.pauseAfterLosses = { count: between(json.pauseAfterLosses.count, 1, 100, 'pauseAfterLosses.count'), hours: between(json.pauseAfterLosses.hours, 1, 720, 'pauseAfterLosses.hours') }
  }
  if (json.coins) {
    if (!Array.isArray(json.coins) || !json.coins.length) fail('A plan needs a "coins" list.')
    plan.rules = json.coins.map((c) => {
      if (!c?.coin) fail('Every entry needs a "coin".')
      only(c, ['coin', 'buyEth', ...ENTRIES, 'takeProfitPct', 'stopLossPct', 'trailingStopPct', 'slippagePct', 'maxTotalEth'], c.coin)
      const used = ENTRIES.filter((k) => c[k] !== undefined)
      if (used.length > 1) fail(`${c.coin}: choose one way to buy, not ${used.join(' and ')}.`)
      if (used.length && c.buyEth === undefined) fail(`${c.coin}: "buyEth" says how much one buy spends.`)
      if (c.buyEth !== undefined && !used.length) fail(`${c.coin}: say when to buy, with "every", "trend", "grid", "dip" or "limitEth".`)
      const r = { ...c, entry: used[0] ?? null }
      if (c.buyEth !== undefined) r.buyEth = amount(c.buyEth, `${c.coin}: buyEth`)
      if (c.limitEth !== undefined) { if (!/^\d*\.?\d{1,30}$/.test(String(c.limitEth)) || !(Number(c.limitEth) > 0)) fail(`${c.coin}: limitEth is the price of one coin in ETH, written out, such as "0.0000012".`); r.limitEth = String(c.limitEth) }
      if (c.maxTotalEth !== undefined) { if (!used.length) fail(`${c.coin}: maxTotalEth belongs to a rule that buys.`); r.maxTotalEth = amount(c.maxTotalEth, `${c.coin}: maxTotalEth`); if (Number(r.maxTotalEth) < Number(r.buyEth)) fail(`${c.coin}: maxTotalEth is smaller than one buy.`) }
      if (c.every !== undefined) r.seconds = span(c.every, c.coin)
      if (c.trend) { only(c.trend, ['fast', 'slow'], `${c.coin}: trend`); between(c.trend.fast, 1, 499, `${c.coin}: trend.fast`); between(c.trend.slow, 2, 500, `${c.coin}: trend.slow`); if (c.trend.fast >= c.trend.slow) fail(`${c.coin}: trend.fast must be shorter than trend.slow.`) }
      if (c.grid) { only(c.grid, ['stepPct', 'levels'], `${c.coin}: grid`); between(c.grid.stepPct, 0.5, 90, `${c.coin}: grid.stepPct`); between(c.grid.levels, 1, 50, `${c.coin}: grid.levels`) }
      if (c.dip) { only(c.dip, ['pct', 'hours'], `${c.coin}: dip`); between(c.dip.pct, 0.5, 95, `${c.coin}: dip.pct`); between(c.dip.hours, 1, 500, `${c.coin}: dip.hours`) }
      for (const k of ['takeProfitPct', 'stopLossPct', 'trailingStopPct']) if (c[k] !== undefined && !(typeof c[k] === 'number' && c[k] > 0)) fail(`${c.coin}: ${k} must be above 0.`)
      if (c.slippagePct !== undefined) between(c.slippagePct, 0.1, 20, `${c.coin}: slippagePct`)
      return r
    })
    const names = plan.rules.map((r) => r.coin.toLowerCase())
    if (new Set(names).size !== names.length) fail('Each coin can be in a plan once.')
  }
  if (json.target) {
    only(json.target, ['weights', 'driftPct', 'slippagePct'], 'target'); only(json.target.weights, Object.keys(json.target.weights ?? {}), 'target.weights')
    const w = Object.entries(json.target.weights)
    if (!w.length) fail('target.weights needs at least one coin.')
    for (const [coin, share] of w) between(share, 0, 100, `target.weights.${coin}`)
    if (w.reduce((t, [, x]) => t + x, 0) > 100) fail('The weights add up to more than 100 percent.')
    plan.target = { weights: json.target.weights, driftPct: between(json.target.driftPct ?? 5, 1, 50, 'target.driftPct'), slippagePct: between(json.target.slippagePct ?? 3, 0.1, 20, 'target.slippagePct') }
  }
  if (json.copy) {
    only(json.copy, ['pen', 'buyEth', 'slippagePct'], 'copy')
    if (!/^0x[0-9a-f]{40}$/i.test(json.copy.pen ?? '')) fail('copy.pen must be the address of the pen to follow.')
    plan.copy = { pen: json.copy.pen, buyEth: amount(json.copy.buyEth, 'copy.buyEth'), slippagePct: between(json.copy.slippagePct ?? 3, 0.1, 20, 'copy.slippagePct') }
  }
  if (json.ai) {
    only(json.ai, ['goal', 'every', 'slippagePct'], 'ai')
    const goal = String(json.ai.goal ?? '').trim()
    if (goal.length < 10 || goal.length > 4000) fail('ai.goal must say in 10 to 4,000 characters how to trade.')
    const seconds = span(json.ai.every ?? '1h', 'ai')
    if (seconds < 300) fail('ai: "every" must be 5m or longer.')
    plan.ai = { goal, every: json.ai.every ?? '1h', seconds, slippagePct: between(json.ai.slippagePct ?? 3, 0.1, 20, 'ai.slippagePct') }
  }
  return plan
}

const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length
const round = (x, d = 2) => Number(x.toFixed(d))
export const needsPrices = (rule) => !!(rule.trend || rule.grid || rule.dip || rule.limitEth || rule.trailingStopPct)

/**
 * What should happen for one coin now? Exits come before buys.
 * held, cost, worth: the position. price: per coin, in ETH. closes: finished hours, oldest first.
 * spentEth: all buys of this coin so far, sales not taken off.
 * lots, lastBuyAt, lastTradeAt, lastTradePrice: see `position`. peak: highest price since the position opened.
 */
export function decide(rule, v) {
  const todo = wish(rule, v)
  return todo?.side === 'buy' && spentUp(rule, v.spentEth ?? 0) ? null : todo
}
/** Has the rule bought for all it may ever spend? */
export const spentUp = (rule, spentEth) => !!rule.maxTotalEth && spentEth + Number(rule.buyEth) > Number(rule.maxTotalEth) * (1 + 1e-9)
function wish(rule, v) {
  const held = Number(v.held), cost = Number(v.cost), worth = v.worth === null || v.worth === undefined ? null : Number(v.worth)
  const sell = (share, reason) => ({ side: 'sell', amount: share, reason }), buy = (reason) => ({ side: 'buy', amount: rule.buyEth, reason })
  if (held > 0 && cost > 0 && worth !== null) {
    const pct = round(((worth - cost) / cost) * 100)
    if (rule.stopLossPct && pct <= -rule.stopLossPct) return sell('all', `Stop loss: ${pct}% against cost, limit -${rule.stopLossPct}%`)
    if (rule.takeProfitPct && pct >= rule.takeProfitPct) return sell('all', `Take profit: +${pct}% against cost, target +${rule.takeProfitPct}%`)
  }
  if (held > 0 && rule.trailingStopPct && v.peak > 0 && v.price > 0) {
    const down = round((1 - v.price / v.peak) * 100)
    if (down >= rule.trailingStopPct) return sell('all', `Trailing stop: ${down}% under the highest price since the first buy, limit ${rule.trailingStopPct}%`)
  }
  const sinceTrade = v.now - (v.lastTradeAt ?? 0)
  if (rule.entry === 'every' && v.now - v.lastBuyAt >= rule.seconds) return buy(`Repeat buy: ${rule.buyEth} ETH every ${rule.every}`)
  if (rule.entry === 'trend') {
    const { fast, slow } = rule.trend, c = v.closes ?? []
    if (c.length > slow) {
      const now = mean(c.slice(-fast)) > mean(c.slice(-slow)), before = mean(c.slice(-fast - 1, -1)) > mean(c.slice(-slow - 1, -1))
      if (held > 0 && !now) return sell('all', `Trend ended: the ${fast}h average fell under the ${slow}h average`)
      if (held === 0 && now && !before && sinceTrade >= HOUR) return buy(`Trend started: the ${fast}h average rose over the ${slow}h average`)
    }
  }
  if (rule.entry === 'dip' && held === 0 && v.price > 0 && (v.closes?.length ?? 0) >= rule.dip.hours && sinceTrade >= rule.dip.hours * HOUR) {
    const down = round((1 - v.price / Math.max(...v.closes.slice(-rule.dip.hours))) * 100)
    if (down >= rule.dip.pct) return buy(`Dip: ${down}% under the highest close of ${rule.dip.hours}h, trigger ${rule.dip.pct}%`)
  }
  if (rule.entry === 'limitEth' && held === 0 && v.price > 0 && v.price <= Number(rule.limitEth) && sinceTrade >= HOUR) return buy(`Price limit: at or under ${rule.limitEth} ETH`)
  if (rule.entry === 'grid' && v.price > 0) {
    const step = rule.grid.stepPct / 100, last = v.lastTradePrice, lots = v.lots ?? 0
    if (!last) return buy('Grid: first step')
    if (held > 0 && worth !== null && worth / held >= last * (1 + step)) return sell(lots > 1 ? `${round(100 / lots)}%` : 'all', `Grid: ${rule.grid.stepPct}% over the last trade, selling one step of ${Math.max(1, lots)}`)
    if (lots < rule.grid.levels && v.price <= last * (1 - step)) return buy(`Grid: ${rule.grid.stepPct}% under the last trade, step ${lots + 1} of ${rule.grid.levels}`)
  }
  return null
}

/** The position in one coin, worked out from its ledger lines (oldest first; kind 0 is a buy). */
export function position(lines) {
  let held = 0, lots = 0, openedAt = null, lastBuyAt = 0, lastTradeAt = 0, lastTradePrice = null
  for (const l of lines) {
    const coins = Number(l.coinAmount), eth = Number(l.ethAmount), at = Number(l.at)
    if (coins > 0) lastTradePrice = eth / coins
    lastTradeAt = at
    if (l.kind === 0) { if (!lots) openedAt = at; held += coins; lots++; lastBuyAt = at }
    else {
      const left = Math.max(0, held - coins)
      lots = held > 0 && left / held > 1e-6 ? Math.max(1, Math.round(lots * (left / held))) : 0
      held = lots ? left : 0
      if (!lots) openedAt = null
    }
  }
  return { lots, openedAt, lastBuyAt, lastTradeAt, lastTradePrice }
}

/** The one trade that brings a pen closest to its target shares, or null. Values in ETH. */
export function rebalance({ weights, driftPct }, { eth, coins, most }) {
  const total = eth + coins.reduce((t, c) => t + c.worth, 0)
  if (!(total > 0)) return null
  const off = Object.entries(weights).map(([name, share]) => {
    const c = coins.find((x) => x.coin.toLowerCase() === name.toLowerCase() || x.symbol?.toLowerCase() === name.toLowerCase())
    return c && { c, name: c.symbol ?? name, share, is: (c.worth / total) * 100 }
  }).filter((x) => x && Math.abs(x.is - x.share) >= driftPct).sort((a, b) => (b.is - b.share) - (a.is - a.share))
  const over = off[0]
  if (over && over.is > over.share) return { side: 'sell', coin: over.c.coin, amount: over.share === 0 ? 'all' : `${round((1 - over.share / over.is) * 100)}%`, reason: `Rebalance: ${over.name} is ${round(over.is, 1)}% of the pen, target ${over.share}%` }
  const under = off.at(-1)
  if (!under) return null
  const spend = Math.min(((under.share - under.is) / 100) * total, most, eth)
  return spend > 0.00001 ? { side: 'buy', coin: under.c.coin, amount: spend.toFixed(8), reason: `Rebalance: ${under.name} is ${round(under.is, 1)}% of the pen, target ${under.share}%` } : null
}

/**
 * Why a plan should not buy now, or null. Worked out from the ledger alone, so a restart does not forget it.
 * sales: the agent's own, oldest first, with at and result. worth and total: this coin and the whole pen. Amounts in one unit.
 */
export function brake(plan, { sales, now, worth, total, spend }) {
  const p = plan.pauseAfterLosses
  if (p) {
    let row = 0
    for (let i = sales.length - 1; i >= 0 && sales[i].result < 0; i--) row++
    const until = row >= p.count ? Number(sales.at(-1).at) + p.hours * HOUR : 0
    if (until > now) return { name: 'PauseAfterLosses', text: `${row} losing sales in a row, so no buys for ${p.hours} hours after the last` }
  }
  if (plan.maxSharePct && total > 0 && ((worth + spend) / total) * 100 > plan.maxSharePct) return { name: 'OverShare', text: `This buy would make it more than ${plan.maxSharePct}% of the pen` }
  return null
}

/** How much of its coins a followed pen sold in each line. Lines oldest first. */
export function shares(lines) {
  const held = new Map()
  return lines.map((l) => {
    const had = held.get(l.coin) ?? 0, coins = Number(l.coinAmount)
    held.set(l.coin, l.kind === 0 ? had + coins : Math.max(0, had - coins))
    return { ...l, share: l.kind === 0 ? null : had > 0 ? Math.min(1, coins / had) : 1 }
  })
}

/**
 * What a plan would have done with past hourly prices.
 * It decides on a finished hour and trades at the next hour's opening price, so it never sees the future.
 * series: { [coin]: candles }, costPct: { [coin]: what one side of a trade costs }.
 */
export function backtest(plan, series, { eth: startEth = 0.1, costPct = {}, limits = {} } = {}) {
  if (plan.kind !== 'coins' && plan.kind !== 'target') fail('Only plans with fixed rules can be tested on past prices.')
  const names = plan.kind === 'coins' ? plan.rules.map((r) => r.coin) : Object.keys(plan.target.weights)
  const feeOf = (n) => (costPct[n] ?? 1) / 100
  const books = new Map(names.map((n) => {
    const candles = series[n]
    if (!candles?.length) fail(`There are no past prices for ${n}.`)
    return [n, { candles, at: new Map(candles.map((c, i) => [c.t, i])), closes: candles.map((c) => c.c), held: 0, cost: 0, lines: [] }]
  }))
  // only hours in which every coin already had a price
  const first = Math.max(...names.map((n) => books.get(n).candles[0].t)), last = Math.min(...names.map((n) => books.get(n).candles.at(-1).t))
  const perBuy = limits.perBuy ?? Infinity, perDay = limits.perDay ?? Infinity, maxLoss = limits.maxLoss ?? Infinity, floor = 1 - (limits.maxSaleLossPct ?? 100) / 100
  let eth = startEth, booked = 0, day = -1, spent = 0, buys = 0, peak = startEth, drop = 0
  const trades = [], refused = {}, curve = [], closed = []
  const no = (why) => { refused[why] = (refused[why] ?? 0) + 1 }
  const run = (n, todo, price, t) => {
    const b = books.get(n), fee = feeOf(n), today = Math.floor(t / 86400)
    if (today !== day) { day = today; spent = 0; buys = 0 }
    if (todo.side === 'buy') {
      const pay = Number(todo.amount)
      if (pay > perBuy) return no('OverPerBuy')
      if (booked < 0 && -booked >= maxLoss) return no('LossLimitReached')
      if (spent + pay > perDay + 1e-15) return no('OverPerDay')
      if (buys >= plan.maxBuysPerDay) return no('TooManyBuys')
      if (pay > eth) return no('NotEnoughEth')
      const stop = brake(plan, { sales: closed, now: t, worth: b.held * price * (1 - fee), spend: pay, total: eth + names.reduce((s, x) => s + books.get(x).held * (books.get(x).mark ?? 0) * (1 - feeOf(x)), 0) })
      if (stop) return no(stop.name)
      const coins = (pay * (1 - fee)) / price
      eth -= pay; spent += pay; buys++; b.held += coins; b.cost += pay
      b.lines.push({ kind: 0, at: t, coinAmount: coins, ethAmount: pay })
      trades.push({ t, side: 'buy', coin: n, eth: pay, coins, result: 0, reason: todo.reason })
    } else {
      const share = todo.amount === 'all' ? 1 : Number(todo.amount.slice(0, -1)) / 100, coins = b.held * share, cost = b.cost * share, got = coins * price * (1 - fee)
      if (!(coins > 0)) return
      if (got < cost * floor) return no('SaleTooFarBelowCost')
      eth += got; booked += got - cost
      closed.push({ at: t, result: got - cost })
      b.held = share === 1 ? 0 : b.held - coins; b.cost = share === 1 ? 0 : b.cost - cost
      b.lines.push({ kind: 1, at: t, coinAmount: coins, ethAmount: got })
      trades.push({ t, side: 'sell', coin: n, eth: got, coins, result: got - cost, reason: todo.reason })
    }
  }
  for (let t = first; t <= last; t += HOUR) {
    const value = () => names.reduce((sum, n) => { const b = books.get(n), i = b.at.get(t); if (i !== undefined) b.mark = b.closes[i]; return sum + b.held * (b.mark ?? 0) * (1 - feeOf(n)) }, eth)
    const total = value()
    curve.push({ t, value: total }); peak = Math.max(peak, total); drop = Math.max(drop, 1 - total / peak)
    const next = (n) => { const b = books.get(n), i = b.at.get(t + HOUR); return i === undefined || t + HOUR > last ? null : b.candles[i].o }
    if (plan.kind === 'target') {
      const todo = rebalance(plan.target, { eth, most: Math.min(perBuy, perDay - (Math.floor((t + HOUR) / 86400) === day ? spent : 0)), coins: names.map((n) => ({ coin: n, worth: books.get(n).held * books.get(n).mark * (1 - feeOf(n)) })) })
      if (todo && next(todo.coin)) run(todo.coin, todo, next(todo.coin), t + HOUR)
      continue
    }
    for (const rule of plan.rules) {
      const n = rule.coin, b = books.get(n), i = b.at.get(t), open = next(n)
      if (i === undefined || !open) continue
      const p = position(b.lines), price = b.closes[i], from = Math.max(0, i - 500)
      const closes = needsPrices(rule) ? b.closes.slice(from, i + 1) : []
      const top = p.openedAt === null ? 0 : Math.max(price, ...b.candles.slice(from, i + 1).filter((c) => c.t >= p.openedAt).map((c) => c.c))
      const todo = decide(rule, { held: b.held, cost: b.cost, worth: b.held * price * (1 - feeOf(n)), now: t + HOUR, price, closes, peak: top, spentEth: b.lines.reduce((s, l) => s + (l.kind === 0 ? l.ethAmount : 0), 0), ...p })
      if (todo) run(n, todo, open, t + HOUR)
    }
  }
  const end = curve.at(-1).value, sales = trades.filter((x) => x.side === 'sell')
  const hold = mean(names.map((n) => { const b = books.get(n), i = b.at.get(first); return (b.mark / b.candles[i ?? 0].o) * (1 - feeOf(n)) ** 2 - 1 }))
  return {
    from: first, to: last, hours: curve.length, startEth, endEth: end, resultPct: (end / startEth - 1) * 100, holdPct: hold * 100, worstDropPct: drop * 100,
    booked, stillInCoins: end - eth, buys: trades.length - sales.length, sales: sales.length, salesWithProfit: sales.filter((x) => x.result > 0).length, trades, refused, curve,
  }
}
