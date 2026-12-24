// An agent's record, worked out from the ledgers of its pens. Pure, so anyone can check our arithmetic.
/**
 * books: [{ pen, owner, lines (oldest first), coins: [{ coin, cost, worth }] }], amounts in wei as BigInt.
 * `used` is the most ETH at work at one time, counting ETH already lost. The return is measured against it,
 * so trading back and forth many times does not make a record look better.
 */
export function record(books, now) {
  const all = books.flatMap((b) => b.lines.map((l) => ({ ...l, pen: b.pen }))).sort((a, b) => Number(a.at) - Number(b.at))
  const at = new Map(), curve = []
  let open = 0n, booked = 0n, used = 0n, bought = 0n, sales = 0, wins = 0
  for (const l of all) {
    const id = `${l.pen}${l.coin}`, c = at.get(id) ?? { held: 0n, cost: 0n }, kind = Number(l.kind)
    if (kind === 0) { c.held += l.coinAmount; c.cost += l.ethAmount; open += l.ethAmount; bought += l.ethAmount }
    else {
      const cost = c.held === 0n ? 0n : l.coinAmount >= c.held ? c.cost : (c.cost * l.coinAmount) / c.held
      c.held = l.coinAmount >= c.held ? 0n : c.held - l.coinAmount; c.cost -= cost; open -= cost
      // the owner's own sales free the money but say nothing about the agent
      if (kind === 1) { booked += l.result; sales++; if (l.result > 0n) wins++; curve.push({ t: Number(l.at), booked }) }
    }
    at.set(id, c)
    const atWork = open + (booked < 0n ? -booked : 0n)
    if (atWork > used) used = atWork
  }
  const trades = all.filter((l) => Number(l.kind) !== 2), first = trades.length ? Number(trades[0].at) : null, last = trades.length ? Number(trades.at(-1).at) : null
  const coins = books.flatMap((b) => b.coins), unpriced = coins.filter((c) => c.worth === null).length
  const waiting = coins.reduce((t, c) => t + (c.worth ?? 0n) - c.cost, 0n), result = booked + waiting // a coin without a price counts as worth nothing
  const days = first === null ? 0 : (now - first) / 86400
  return {
    trades: trades.length, buys: trades.length - sales, sales, salesWithProfit: wins, bought, booked, waiting, result, used, unpriced,
    returnPct: used > 0n ? Number((result * 1_000_000n) / used) / 10_000 : null, owners: new Set(books.filter((b) => b.lines.length).map((b) => b.owner)).size,
    quantumSigned: trades.filter((l) => l.quantum).length, first, last, days: Math.floor(days), rung: rung(trades.length, days), curve,
  }
}
/** Time and number of trades, nothing else. More pens or bigger trades do not help. */
export const RUNGS = { new: 'New', regular: 'Regular', long: 'Long record' }
const rung = (trades, days) => (trades >= 50 && days >= 60 ? 'long' : trades >= 10 && days >= 7 ? 'regular' : 'new')
/** Agents with a record first, by return; new ones after them, by age. */
export const ranked = (list) => [...list].sort((a, b) => (a.rung === 'new') - (b.rung === 'new') || (a.rung === 'new' ? (a.first ?? 0) - (b.first ?? 0) : (b.returnPct ?? -1e9) - (a.returnPct ?? -1e9)))
