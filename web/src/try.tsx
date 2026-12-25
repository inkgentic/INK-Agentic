import { useState } from 'react'
import { racePlans, testPlan } from '../../shared/testplan.js'
import { A } from './main'
import { Outcome, PlanForm, type Test } from './plan'
import { loadCoins, pct, useAct, useApp, useLoad, type Coin } from './lib'

const prices = async (address: string, hours: number) => { const r = await fetch(`/api/candles/${address}?hours=${hours}`), j = await r.json(); if (!r.ok) throw new Error(j.error); return j.candles }
type Row = { name: string; plan: unknown; resultPct: number; firstHalfPct: number; secondHalfPct: number; worstDropPct?: number; trades?: number }
type RaceResult = { coin: string; days: number; buyEth: number; roundTripCostPct: number; rows: Row[]; holding: Omit<Row, 'name' | 'plan'> }
function Race({ list, find }: { list: Coin[]; find: (w: string) => Promise<Coin | undefined> }) {
  const { client } = useApp(), { busy, error, act } = useAct(), [coin, setCoin] = useState(list[0]?.address ?? ''), [days, setDays] = useState('30'), [size, setSize] = useState('0.01'), [r, setR] = useState<RaceResult | null>(null), [pick, setPick] = useState(-1)
  const go = () => act('race', async () => { setPick(-1); setR(await racePlans({ client, coin, find, prices, days: Number(days), buyEth: Number(size) } as any) as RaceResult) })
  const line = (x: Omit<Row, 'name' | 'plan'>) => <><td className="n">{pct(x.resultPct)}</td><td className="n">{pct(x.firstHalfPct)}</td><td className="n">{pct(x.secondHalfPct)}</td><td className="n">{x.worstDropPct === undefined ? '' : `-${x.worstDropPct.toFixed(1)}%`}</td><td className="n">{x.trades ?? ''}</td></>
  return <section className="race"><h2>Or compare the usual ones</h2>
    <p className="look">Eight common plans for one coin, on the same old prices, next to simply holding. Each half of the time is also tested alone, because a plan that only won in one half was probably lucky.</p>
    <form className="runbar" onSubmit={(e) => { e.preventDefault(); go() }}>
      <label>Coin<select value={coin} onChange={(e) => setCoin(e.target.value as any)}>{list.slice(0, 60).map((c) => <option key={c.address} value={c.address}>{c.symbol} · {c.name}</option>)}</select></label>
      <label>Over<select value={days} onChange={(e) => setDays(e.target.value)}><option value="14">The last 14 days</option><option value="30">The last 30 days</option><option value="80">The last 80 days</option></select></label>
      <label>One buy, ETH<input inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value.trim())} /></label>
      <button className="btn" disabled={!!busy || !coin}>{busy ? 'Reading old prices…' : 'Compare'}</button></form>
    <div aria-live="polite">{error && <p className="bad" role="alert">{error}</p>}{r && <div className={busy ? 'dim' : ''}>
      <div className="scroll"><table className="ledger wide"><caption>{r.coin}, {r.days} days, {r.buyEth} ETH a buy, starting with ten times that</caption><thead><tr><th>Plan</th><th className="n">Result</th><th className="n">First half</th><th className="n">Second half</th><th className="n">Worst drop</th><th className="n">Trades</th><th /></tr></thead>
        <tbody>{r.rows.map((x, i) => <tr key={x.name}><th scope="row">{x.name}</th>{line(x)}<td><button type="button" className="text" aria-expanded={pick === i} onClick={() => setPick(pick === i ? -1 : i)}>{pick === i ? 'Hide' : 'Show plan'}</button></td></tr>)}
          <tr><th scope="row">Buy at the start and hold</th>{line(r.holding)}<td /></tr></tbody></table></div>
      {pick >= 0 && <pre tabIndex={0}><code>{JSON.stringify(r.rows[pick].plan, null, 2)}</code></pre>}
      <p className="note">The best of eight plans on old prices always looks good, and most of that is luck. Holding puts in all the ETH on the first day; the plans put it in bit by bit, so they win or lose less. A round trip in this coin costs {r.roundTripCostPct.toFixed(1)}% right now, and that is counted in every row.</p></div>}</div>
  </section>
}
export function Try() {
  const { client } = useApp(), coins = useLoad(loadCoins, []), { busy, error, act } = useAct()
  const [days, setDays] = useState('30'), [eth, setEth] = useState('0.1'), [r, setR] = useState<{ test: Test; plan: unknown } | null>(null), [copied, setCopied] = useState(false)
  const find = async (w: string) => (coins.data ?? []).find((c: Coin) => c.address.toLowerCase() === w.toLowerCase() || c.symbol.toLowerCase() === w.toLowerCase())
  const text = r && JSON.stringify(r.plan, null, 2)
  return <main className="wrap page">
    <h1>Try a plan on old prices</h1>
    <p className="lead">A plan is a set of fixed rules your agent follows without a model. See what it would have done with real Hookit prices before you let it near a pen. You need no wallet for this.</p>
    <div className="trial">
      <div className="sheet pad2">
        {coins.error ? <p className="bad" role="alert">{coins.error} <button className="text" onClick={coins.reload}>Try again</button></p> : !coins.data ? <p className="wait">Loading coins from Hookit…</p> : <>
          <div className="row two-up"><label>Test over<select value={days} onChange={(e) => setDays(e.target.value)}><option value="7">The last 7 days</option><option value="30">The last 30 days</option><option value="80">The last 80 days</option></select></label><label>Start with, ETH<input inputMode="decimal" value={eth} onChange={(e) => setEth(e.target.value.trim())} /></label></div>
          <PlanForm priceOf={async (a) => (await prices(a, 24)).at(-1).c} coins={coins.data} submit={busy ? 'Reading old prices…' : 'Test this plan'} busy={!!busy} onPlan={(plan) => act('test', async () => { setCopied(false); setR({ plan, test: (await testPlan({ client, plan, find, prices, days: Number(days), eth: Number(eth) })) as Test }) })} />
          {error && <p className="bad" role="alert">{error}</p>}</>}
      </div>
      <div aria-live="polite" className={busy ? 'dim' : ''}>{r ? <><Outcome r={r.test} />
        <h2>Let it run</h2>
        <p>Save this as <code>plan.json</code> in your copy of INKgentic. Start with a practice pen: live prices, pretend ETH.</p>
        <pre tabIndex={0}><code>{text}</code></pre>
        <p><button className="btn line" onClick={() => navigator.clipboard.writeText(text!).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy the plan'}</button></p>
        <pre tabIndex={0}><code>{`node agent/cli.mjs practice --coins ${r.test.coins.map((c) => ((coins.data ?? []).filter((x) => x.symbol.toLowerCase() === c.symbol.toLowerCase()).length > 1 ? c.address : c.symbol)).join(',')} --eth ${eth}\nnode agent/cli.mjs run plan.json --practice --send`}</code></pre>
        <p className="fine"><A to="/docs#plan">Everything a plan can say</A></p></>
        : <div className="blank"><p>Your result appears here: the value of the pen over time, every trade it would have made, and what simply holding would have done.</p></div>}</div>
    </div>
    {coins.data && <Race list={coins.data} find={find} />}
  </main>
}
