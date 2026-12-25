// Follows a plan on a pen, real or practice. One `round` looks at everything once.
import { formatEther, formatUnits, isAddress } from 'viem'
import { readLines, readPen } from '../shared/ink.js'
import { fetchCandles } from '../shared/hookit.js'
import { brake, decide, needsPrices, position, readPlan, rebalance, shares, spentUp } from '../shared/strategy.js'
import { checkCoin, explain } from './core.mjs'
export { decide, readPlan }

const FRESH = 900 // a copied trade older than this is left alone
/**
 * mode: 'rehearse' only checks trades, 'ask' hands each one to `approve`, 'send' trades.
 * `log` gets one short line per event. The runner keeps no state that matters: a restart picks up from the ledger.
 */
export function runner(agent, plan, { mode = 'rehearse', log = console.log, approve = async () => false, propose, record = () => {}, prices = fetchCandles, now = () => Math.floor(Date.now() / 1000) } = {}) {
  const startedAt = now(), copied = new Set(), broken = new Map(), cache = new Map()
  let aiAt = 0

  async function candles(coin) {
    const old = cache.get(coin)
    if (old && now() - old.at < 60) return old.list
    const list = await prices(coin, 510)
    cache.set(coin, { at: now(), list })
    return list
  }
  /** One trade, with the brakes that belong to the runner. */
  async function act(state, todo, slippagePct) {
    const id = `${todo.side} ${todo.coin}`, bad = broken.get(id)
    if (bad?.n >= 3 && now() - bad.at < 3600) return
    if (todo.side === 'buy' && state.buysToday >= plan.maxBuysPerDay) return log(`${todo.symbol}: ${plan.maxBuysPerDay} buys today, the plan’s limit. No more until midnight UTC.`)
    if (todo.side === 'buy') {
      const stop = brake(plan, { ...state, now: now(), worth: state.worthOf(todo.coin), spend: Number(todo.amount) })
      if (stop) return log(`${todo.symbol}: ${stop.text}.`)
    }
    try {
      const order = { coin: todo.coin, amount: todo.amount, reason: todo.reason, slippagePct }
      if (mode === 'ask') {
        await agent.trade(todo.side, { ...order, dryRun: true })
        const yes = await approve({ ...order, side: todo.side, symbol: todo.symbol })
        if (yes === null) return // the owner said no a moment ago
        if (!yes) return log(`${todo.symbol}: ${todo.reason} -> waiting for your yes`)
      }
      const done = await agent.trade(todo.side, { ...order, dryRun: mode === 'rehearse' })
      broken.delete(id)
      if (done.sent && todo.side === 'buy') state.buysToday++
      if (done.sent) record('trade decision', { side: todo.side, coin: todo.coin, symbol: todo.symbol, amount: todo.amount, why: todo.reason, tx: done.tx })
      log(`${todo.symbol}: ${todo.reason} -> ${done.sent ? `${todo.side === 'buy' ? 'bought' : 'sold'}, ${done.tx}` : 'dry run, would be accepted'}`)
      return done.sent
    } catch (e) {
      const n = (bad && now() - bad.at < 3600 ? bad.n : 0) + 1
      broken.set(id, { n, at: now() })
      if (mode === 'send') record('refused trade', { side: todo.side, coin: todo.coin, symbol: todo.symbol, amount: todo.amount, why: todo.reason, refusal: explain(e).slice(0, 300) })
      log(`${todo.symbol}: ${todo.reason} -> refused: ${explain(e)}${n === 3 ? ' Three refusals in a row, so this trade rests for an hour.' : ''}`)
    }
  }

  async function round() {
    const [{ snap, coins }, lines] = await Promise.all([agent.holdings(), agent.lines(plan.rules?.some((r) => r.maxTotalEth) ? 5000 : 1000)])
    const oldFirst = [...lines].reverse().map((l) => ({ ...l, at: Number(l.at), kind: Number(l.kind) })), today = Math.floor(now() / 86400)
    const state = { buysToday: oldFirst.filter((l) => l.kind === 0 && Math.floor(l.at / 86400) === today).length, sales: oldFirst.filter((l) => l.kind === 1).map((l) => ({ at: l.at, result: Number(l.result) })), total: Number(formatEther(snap.ethBalance + coins.reduce((t, c) => t + (c.worth ?? 0n), 0n))), worthOf: (coin) => Number(formatEther(coins.find((c) => c.coin === coin)?.worth ?? 0n)) }
    if (snap.capped) return log('The cap is on. The owner stopped this pen.')
    const named = (name) => coins.find((c) => c.coin.toLowerCase() === name.toLowerCase()) ?? coins.find((c) => c.symbol.toLowerCase() === name.toLowerCase())

    if (plan.kind === 'coins') {
      for (const rule of plan.rules) {
        try {
          const c = named(rule.coin)
          if (!c) { log(`${rule.coin}: not on this pen`); continue }
          const own = oldFirst.filter((l) => l.coin === c.coin), spentEth = own.reduce((s, l) => s + (l.kind === 0 ? Number(formatEther(l.ethAmount)) : 0), 0)
          const p = position(own), view = { spentEth, held: c.held, cost: c.cost, worth: c.worth, now: now(), ...p }
          if (needsPrices(rule)) {
            const list = await candles(c.coin), hour = Math.floor(now() / 3600) * 3600, done = list.filter((x) => x.t < hour), price = list.at(-1)?.c ?? 0
            Object.assign(view, { price, closes: done.map((x) => x.c), peak: p.openedAt === null ? 0 : Math.max(price, ...list.filter((x) => x.t >= p.openedAt).map((x) => x.c)) })
            // the ledger's price is per smallest unit in wei; Hookit's is per coin in ETH
            const unit = 10 ** (c.decimals - 18)
            if (view.lastTradePrice) view.lastTradePrice *= unit
            Object.assign(view, { held: Number(formatUnits(c.held, c.decimals)), cost: Number(formatEther(c.cost)), worth: c.worth === null ? null : Number(formatEther(c.worth)) })
          }
          const todo = decide(rule, view)
          if (!todo) log(`${c.symbol}: ${spentUp(rule, spentEth) ? `bought for ${rule.maxTotalEth} ETH in all, the plan’s limit. Only selling now` : 'nothing to do'}`)
          else await act(state, { ...todo, coin: c.coin, symbol: c.symbol }, rule.slippagePct ?? 3)
        } catch (e) { log(`${rule.coin}: ${explain(e)}`) }
      }
    }
    if (plan.kind === 'target') {
      if (coins.some((c) => c.worth === null)) return log('A coin has no price right now, so nothing is rebalanced.')
      const missing = Object.keys(plan.target.weights).filter((n) => !named(n))
      if (missing.length) return log(`${missing.join(', ')}: not on this pen`)
      const least = snap.limits.perBuy < snap.leftToday ? snap.limits.perBuy : snap.leftToday
      const todo = rebalance(plan.target, { eth: Number(formatEther(snap.ethBalance)), most: Number(formatEther(least)), coins: coins.map((c) => ({ coin: c.coin, symbol: c.symbol, worth: Number(formatEther(c.worth)) })) })
      if (!todo) log('Shares are close enough to the target')
      else await act(state, { ...todo, symbol: named(todo.coin).symbol }, plan.target.slippagePct)
    }
    if (plan.kind === 'copy') await copy(state, coins)
    if (plan.kind === 'ai') {
      if (now() - aiAt < plan.ai.seconds) return
      if (!propose) return log('The AI trader is not set up.')
      aiAt = now()
      try {
        const [status, ledger, facts] = await Promise.all([agent.status(), agent.ledger(20), Promise.all(coins.map(async (c) => {
          const [check, list] = await Promise.all([checkCoin(agent.client, c, '0.01').catch((e) => ({ symbol: c.symbol, address: c.coin, noQuote: explain(e) })), candles(c.coin).catch(() => [])])
          return { ...check, closesEthLast48h: list.slice(-48).map((x) => Number(x.c.toPrecision(4))) }
        }))])
        const { owner, writer, quantum, ...rest } = status
        const answer = await propose({ goal: plan.ai.goal, status: rest, coins: facts, ledger: ledger.map(({ at, did, symbol, eth, resultEth, reason }) => ({ at, did, symbol, eth, resultEth, reason })) })
        log(`AI (${answer.model}, ${answer.tokens.in} + ${answer.tokens.out} tokens): ${answer.say}`)
        if (mode !== 'rehearse') record('model decision', { model: answer.model, said: answer.say, trades: answer.trades })
        for (const t of answer.trades) {
          const c = named(t.coin)
          if (!c) log(`AI: ${t.coin} is not on this pen, left out`)
          else await act(state, { ...t, coin: c.coin, symbol: c.symbol }, plan.ai.slippagePct)
        }
      } catch (e) { log(`AI: ${explain(e)}`) }
    }
  }

  async function copy(state, coins) {
    const { pen, buyEth, slippagePct } = plan.copy
    if (isAddress(agent.pen) && agent.pen.toLowerCase() === pen.toLowerCase()) return log('A pen cannot copy itself.')
    const [lead, lines] = await Promise.all([readPen(agent.client, pen), readLines(agent.client, pen, 0, 1000)])
    const all = shares([...lines].reverse()), first = Number(lead.lineCount) - all.length
    let did = 0
    for (const [i, l] of all.entries()) {
      const at = Number(l.at), id = first + i + 1
      if (at < startedAt || now() - at > FRESH || copied.has(id)) continue
      const c = coins.find((x) => x.coin === l.coin), tag = `Copy of line ${id} of ${pen.slice(0, 6)}…${pen.slice(-4)}`
      copied.add(id)
      if (!c) { log(`${tag}: its coin is not on your pen`); continue }
      if (l.kind === 0) { did++; await act(state, { side: 'buy', coin: c.coin, symbol: c.symbol, amount: buyEth, reason: tag }, slippagePct) }
      else if (c.held > 0n) { did++; await act(state, { side: 'sell', coin: c.coin, symbol: c.symbol, amount: l.share > 0.999 ? 'all' : `${(l.share * 100).toFixed(2)}%`, reason: tag }, slippagePct) }
    }
    if (did) return
    // whatever was missed while this was not running: never keep a coin the other pen has left
    for (const c of coins) {
      const theirs = lead.coins.find((x) => x.coin === c.coin)
      if (c.held > 0n && theirs && theirs.held === 0n) return act(state, { side: 'sell', coin: c.coin, symbol: c.symbol, amount: 'all', reason: `Copy: ${pen.slice(0, 6)}…${pen.slice(-4)} holds none of this coin` }, slippagePct)
    }
    log('Nothing new to copy')
  }
  return { round }
}
