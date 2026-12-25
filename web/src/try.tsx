import { useState } from 'react'
import { testPlan } from '../../shared/testplan.js'
import { A } from './main'
import { Outcome, PlanForm, type Test } from './plan'
import { loadCoins, useAct, useApp, useLoad, type Coin } from './lib'

const prices = async (address: string, hours: number) => { const r = await fetch(`/api/candles/${address}?hours=${hours}`), j = await r.json(); if (!r.ok) throw new Error(j.error); return j.candles }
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
  </main>
}
