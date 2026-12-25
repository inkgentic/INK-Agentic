import { useEffect, useMemo, useState } from 'react'
import { readPlan } from '../../shared/strategy.js'
import { Chart } from './chart'

export type PickCoin = { address: string; symbol: string; name: string }
export type Test = { from: number; to: number; hours: number; startEth: number; endEth: number; resultPct: number; holdPct: number; worstDropPct: number; buys: number; sales: number; salesWithProfit: number; refused: Record<string, number>; trades: { t: number; side: string; coin: string; eth: number; result: number; reason: string }[]; curve: { t: number; value: number }[]; coins: { name: string; symbol: string; address: string; roundTripCostPct: number }[] }

const KINDS: [string, string, string][] = [
  ['every', 'Buy a little, regularly', 'Spends the same amount again and again, whatever the price does.'],
  ['trend', 'Follow a trend', 'Buys when the short average price rises over the long one, and sells everything when it falls back under.'],
  ['dip', 'Buy a dip', 'Buys once when the price is far enough under its recent high. Set a profit target or a stop, or it never sells.'],
  ['limit', 'Buy at a price', 'Buys once when the price is at or under yours. After it sold everything, it can buy again.'],
  ['grid', 'Trade a range', 'Buys one step each time the price falls, and sells one step each time it rises.'],
  ['target', 'Hold fixed shares', 'Keeps each coin at a share of the pen and trades back when it drifts.'],
  ['copy', 'Copy another pen', 'Repeats the buys of a pen you trust with your own amount, and sells when it sells.'],
  ['ai', 'AI trader', 'A model reads your rules, the prices and the pen, and decides. It costs money per decision.'],
]
/** Turns a few answers into a plan. `onPlan` gets the plan, or null while something is missing. */
export function PlanForm({ coins, live, submit, busy, onPlan, priceOf }: { priceOf?: (address: string) => Promise<number>; coins: PickCoin[]; live?: boolean; submit: string; busy?: boolean; onPlan: (plan: unknown) => void }) {
  const [kind, setKind] = useState('every'), [picked, setPicked] = useState<string[]>(() => coins[0] ? [coins[0].address] : [])
  const [f, setF] = useState({ buy: '0.005', every: '1d', fast: '6', slow: '24', pct: '15', hours: '24', step: '8', levels: '5', drift: '5', profit: '', stop: '', trail: '', pen: '', goal: '', aiEvery: '1h', most: '24', total: '' }), [shares, setShares] = useState<Record<string, string>>({}), [limits, setLimits] = useState<Record<string, string>>({}), [now, setNow] = useState<Record<string, string>>({})
  const on = (k: keyof typeof f) => ({ value: f[k], onChange: (e: any) => setF({ ...f, [k]: e.target.value }) }), n = (s: string) => (s.trim() === '' ? undefined : Number(s))
  const twice = (c: PickCoin) => coins.filter((x) => x.symbol.toLowerCase() === c.symbol.toLowerCase()).length > 1, nameOf = (a: string) => { const c = coins.find((x) => x.address === a)!; return twice(c) ? a : c.symbol }
  const mine = picked.filter((a) => coins.some((c) => c.address === a)), needsCoins = kind !== 'copy' && kind !== 'ai'
  const { plan, error } = useMemo(() => {
    const exits = { takeProfitPct: n(f.profit), stopLossPct: n(f.stop), trailingStopPct: n(f.trail) }
    const entry = { every: { every: f.every }, trend: { trend: { fast: n(f.fast), slow: n(f.slow) } }, dip: { dip: { pct: n(f.pct), hours: n(f.hours) } }, grid: { grid: { stepPct: n(f.step), levels: n(f.levels) } }, limit: {} }[kind]
    const raw = kind === 'target' ? { target: { weights: Object.fromEntries(mine.map((a) => [nameOf(a), Number(shares[a] ?? Math.floor(60 / mine.length))])), driftPct: n(f.drift) } }
      : kind === 'copy' ? { copy: { pen: f.pen.trim(), buyEth: f.buy } } : kind === 'ai' ? { ai: { goal: f.goal, every: f.aiEvery } }
      : { coins: mine.map((a) => ({ coin: nameOf(a), buyEth: f.buy, ...entry, ...(kind === 'limit' && { limitEth: limits[a] ?? '' }), ...exits, maxTotalEth: f.total || undefined })) }
    const plan = JSON.parse(JSON.stringify({ ...raw, maxBuysPerDay: n(f.most) === 24 ? undefined : n(f.most) }))
    if (needsCoins && !mine.length) return { plan, error: 'Pick at least one coin.' }
    const open = kind === 'limit' && mine.find((a) => !limits[a])
    if (open) return { plan, error: `Say the highest price for ${coins.find((c) => c.address === open)!.symbol}.` }
    try { readPlan(plan); return { plan, error: null } } catch (e: any) { return { plan, error: e.message as string } }
  }, [kind, f, shares, limits, mine.join()])
  useEffect(() => { if (kind === 'limit' && priceOf) for (const a of mine) if (!now[a]) priceOf(a).then((p) => p > 0 && setNow((o) => ({ ...o, [a]: p.toLocaleString('en-US', { maximumSignificantDigits: 4, useGrouping: false }) })), () => {}) }, [kind, mine.join()])
  const toggle = (a: string) => setPicked(mine.includes(a) ? mine.filter((x) => x !== a) : [...mine, a]), about = KINDS.find(([k]) => k === kind)![2]
  return <form className="planform" onSubmit={(e) => { e.preventDefault(); if (!error) onPlan(plan) }}>
    <label>What should it do?<select value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.filter(([k]) => live || (k !== 'copy' && k !== 'ai')).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select><small>{about}</small></label>
    {needsCoins && <div role="group" aria-label="Coins"><b>Coins</b><div className="chips">{mine.map((a) => { const c = coins.find((x) => x.address === a)!; return <button type="button" className="chip" key={a} onClick={() => toggle(a)} aria-label={`Remove ${c.symbol}`}>{c.symbol}<span aria-hidden="true">×</span></button> })}</div>
      {mine.length < 8 && <select aria-label="Add a coin" value="" onChange={(e) => e.target.value && toggle(e.target.value)}><option value="">Add a coin</option>{coins.filter((c) => !mine.includes(c.address)).map((c) => <option key={c.address} value={c.address}>{c.symbol} ({c.name}){twice(c) ? ` ${c.address.slice(0, 6)}…` : ''}</option>)}</select>}</div>}
    <div className="row">
      {kind !== 'target' && kind !== 'ai' && <label>ETH per buy<input inputMode="decimal" {...on('buy')} /></label>}
      {kind === 'every' && <label>How often<select {...on('every')}>{[['1h', 'Every hour'], ['6h', 'Every 6 hours'], ['12h', 'Every 12 hours'], ['1d', 'Every day'], ['7d', 'Every week']].map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>}
      {kind === 'trend' && <><label>Short average, hours<input inputMode="numeric" {...on('fast')} /></label><label>Long average, hours<input inputMode="numeric" {...on('slow')} /></label></>}
      {kind === 'dip' && <><label>Percent under the high<input inputMode="decimal" {...on('pct')} /></label><label>High of the last hours<input inputMode="numeric" {...on('hours')} /></label></>}
      {kind === 'grid' && <><label>Size of a step, %<input inputMode="decimal" {...on('step')} /></label><label>Most steps<input inputMode="numeric" {...on('levels')} /></label></>}
      {kind === 'target' && <>{mine.map((a) => <label key={a}>{coins.find((c) => c.address === a)!.symbol}, % of the pen<input inputMode="decimal" value={shares[a] ?? String(Math.floor(60 / mine.length))} onChange={(e) => setShares({ ...shares, [a]: e.target.value })} /></label>)}<label>Trade when off by, points<input inputMode="decimal" {...on('drift')} /></label></>}
      {kind === 'ai' && <label>Decide<select {...on('aiEvery')}>{[['15m', 'Every 15 minutes'], ['1h', 'Every hour'], ['6h', 'Every 6 hours'], ['1d', 'Every day']].map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>}
    </div>
    {kind === 'limit' && <div className="row">{mine.map((a) => <label key={a}>{coins.find((c) => c.address === a)!.symbol}, highest price in ETH<input inputMode="decimal" value={limits[a] ?? ''} placeholder={now[a] ?? '0.0000012'} onChange={(e) => setLimits({ ...limits, [a]: e.target.value.trim() })} />{now[a] && <small>One coin costs {now[a]} ETH now.</small>}</label>)}</div>}
    {kind === 'copy' && <label>Pen to copy<input className="mono" placeholder="0x…" spellCheck={false} {...on('pen')} /></label>}
    {kind === 'ai' && <label>Your rules, in your own words<textarea rows={6} {...on('goal')} placeholder="Buy only when a coin rose today on more trades than yesterday. Never hold more than two coins. Take profit in halves." /></label>}
    {needsCoins && kind !== 'target' && <div className="row">
      <label>Take profit at, %<input inputMode="decimal" placeholder="Off" {...on('profit')} /></label><label>Stop loss at, %<input inputMode="decimal" placeholder="Off" {...on('stop')} /></label><label>Trailing stop, %<input inputMode="decimal" placeholder="Off" {...on('trail')} /></label></div>}
    <div className="row"><label>Most buys per day<input inputMode="numeric" {...on('most')} /></label>{needsCoins && kind !== 'target' && <label>Most ETH for each coin, ever<input inputMode="decimal" placeholder="No total" {...on('total')} /></label>}</div>
    <button className="btn big" disabled={!!error || busy}>{submit}</button>
    <p className="fine" role="status">{error}</p>
  </form>
}

const REFUSED: Record<string, string> = { OverPerBuy: 'over the limit per buy', OverPerDay: 'over the limit per day', LossLimitReached: 'loss limit reached', SaleTooFarBelowCost: 'too far below cost', TooManyBuys: 'too many buys that day', NotEnoughEth: 'no ETH left' }
const pc = (n: number) => `${n > 0 ? '+' : ''}${n.toLocaleString('en-US', { maximumFractionDigits: Math.abs(n) < 100 ? 1 : 0 })}%`, e4 = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 5 })
export function Outcome({ r }: { r: Test }) {
  const [all, setAll] = useState(false), rows = [...r.trades].reverse(), name = (c: string) => r.coins.find((x) => x.name === c)?.symbol ?? c, no = Object.entries(r.refused)
  return <div className="outcome">
    <p className="figure">{pc(r.resultPct)}</p>
    <p className="lead">{e4(r.startEth)} ETH would have become {e4(r.endEth)} ETH in {Math.round(r.hours / 24)} days. Buying at the start and holding: {pc(r.holdPct)}.</p>
    {r.holdPct > 50 && <p className="note">{r.coins.length > 1 ? 'These coins' : r.coins[0].symbol} already rose a lot in this time, which is probably why you see {r.coins.length > 1 ? 'them' : 'it'} on the list today. You could not have known that at the start, so do not expect this result again.</p>}
    <Chart label="Value of the pen in percent of the start" points={r.curve.map((p) => ({ t: p.t, v: (p.value / r.startEth - 1) * 100 }))} format={pc} base={0} baseName="Start" floor={-100} />
    <dl className="facts"><div><dt>Trades</dt><dd>{r.buys} buys, {r.sales} sales</dd></div><div><dt>Sales with a profit</dt><dd>{r.salesWithProfit} of {r.sales}</dd></div><div><dt>Worst drop from a high</dt><dd>{pc(-r.worstDropPct)}</dd></div>
      {r.coins.map((c) => <div key={c.address}><dt>Round trip in {c.symbol} costs</dt><dd>{c.roundTripCostPct.toFixed(1)}%</dd></div>)}{no.length > 0 && <div><dt>Buys and sales refused</dt><dd>{no.map(([k, n]) => `${n} ${REFUSED[k] ?? k}`).join(', ')}</dd></div>}</dl>
    {rows.length > 0 ? <div className="scroll"><table className="ledger"><caption className="sr">Trades of the test, newest first</caption><thead><tr><th>When</th><th>Trade</th><th className="n">ETH</th><th className="n">Result</th></tr></thead><tbody>{rows.slice(0, all ? 500 : 8).map((t, i) => <tr key={i}><td>{new Date(t.t * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td><td>{t.side === 'buy' ? 'Bought' : 'Sold'} {name(t.coin)}<q>{t.reason}</q></td><td className="n">{e4(t.eth)}</td><td className={`n ${t.result < 0 ? 'bad' : ''}`}>{t.side === 'sell' ? `${t.result > 0 ? '+' : ''}${e4(t.result)}` : ''}</td></tr>)}</tbody></table></div> : <p>The plan did not trade in this time.</p>}
    {rows.length > 8 && <button className="text" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length} trades`}</button>}
    <p className="fine">Past prices say little about later ones, and coins on today’s list are the ones that survived. The test decides once an hour, uses today’s trading cost for every past trade, and assumes your trades do not move the price.</p>
  </div>
}
