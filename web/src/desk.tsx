import { StrictMode, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/bodoni-moda/index.css'
import '@fontsource-variable/bodoni-moda/wght-italic.css'
import '@fontsource-variable/familjen-grotesk/index.css'
import '@fontsource/dm-mono/400.css'
import './style.css'
import { Outcome, PlanForm, type PickCoin, type Test } from './plan'

const token = location.hash.slice(1) || sessionStorage.getItem('desk') || ''
if (location.hash) { sessionStorage.setItem('desk', token); history.replaceState(null, '', '/') }
async function call(what: string, body?: unknown) {
  let r: Response
  try { r = await fetch(`/api/${what}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-desk-token': token }, body: body === undefined ? undefined : JSON.stringify(body) }) } catch { throw new Error('The desk is closed. Start it again in the terminal: node agent/cli.mjs desk') }
  const j = await r.json()
  if (!r.ok) throw new Error(j.error)
  return j
}
type Holding = { symbol: string; address: string; canBuy: boolean; held: string; paidEth: string; sellsNowForEth: string | null; resultPct: number | null }
type State = { version: string; pens: string[]; real: string | null; pen: string | null; plan: any; running: { mode: string; since: number; last: number | null } | null; notes: { at: number; text: string }[]; waiting: { id: string; side: string; symbol: string; amount: string; reason: string }[]; error: string | null; startEth?: string | null
  status?: { name: string; practice: boolean; stopped: boolean; expires: string; ethInPen: string; mostPerBuyEth: string; leftTodayEth: string; buyingStopsAtLossEth: string; bookedResultEth: string; trades: number; agentGasEth: string | null; holdings: Holding[] }; ledger?: { at: string; did: string; symbol: string; eth: string; resultEth: string; reason: string }[] }
const e4 = (x: string | number, sign = false) => { const n = Number(x); return `${sign && n > 0 ? '+' : ''}${n.toLocaleString('en-US', { maximumFractionDigits: 5 })}` }, time = (t: number) => new Date(t).toLocaleTimeString('en-GB'), penName = (p: string) => (p.startsWith('practice:') ? `Practice: ${p.slice(9)}` : `${p.slice(0, 6)}…${p.slice(-4)} on Ink`)

function NewPractice({ coins, taken, done, act, busy }: { coins: PickCoin[]; taken: string[]; done: () => void; act: Act; busy: string | null }) {
  const [f, setF] = useState({ name: taken.includes('main') ? '' : 'main', eth: '0.5', perBuy: '0.02', perDay: '0.1', maxLoss: '0.1' }), [picked, setPicked] = useState<string[]>([]), on = (k: keyof typeof f) => ({ value: f[k], onChange: (e: any) => setF({ ...f, [k]: e.target.value.trim() }) }), exists = taken.includes(f.name)
  return <form className="planform" onSubmit={(e) => { e.preventDefault(); act('practice', async () => { await call('practice', { ...f, coins: picked, replace: exists }); done() }) }}>
    <p>A practice pen has pretend ETH and real prices. It keeps the same limits as a pen on Ink, and nothing is sent anywhere.</p>
    <div className="chips">{picked.map((a) => <button type="button" className="chip" key={a} onClick={() => setPicked(picked.filter((x) => x !== a))} aria-label={`Remove ${coins.find((c) => c.address === a)?.symbol}`}>{coins.find((c) => c.address === a)?.symbol}<span aria-hidden="true">×</span></button>)}</div>
    <label>Coins it may trade<select value="" onChange={(e) => setPicked([...picked, e.target.value])}><option value="">Add a coin</option>{coins.filter((c) => !picked.includes(c.address)).map((c) => <option key={c.address} value={c.address}>{c.symbol} ({c.name}) {c.address.slice(0, 6)}…</option>)}</select></label>
    <div className="row"><label>Name<input {...on('name')} /></label><label>Pretend ETH<input inputMode="decimal" {...on('eth')} /></label><label>Most per buy<input inputMode="decimal" {...on('perBuy')} /></label><label>Most per day<input inputMode="decimal" {...on('perDay')} /></label><label>Stop buying after losing<input inputMode="decimal" {...on('maxLoss')} /></label></div>
    {exists && <p className="bad">There is already a practice pen with this name. Making this one erases it and its trades.</p>}
    <button className="btn" disabled={!!busy || !picked.length || !f.name}>{exists ? 'Erase it and start again' : 'Make the practice pen'}</button></form>
}
type Act = (label: string, run: () => Promise<unknown>) => Promise<void>

function Desk() {
  const [s, setS] = useState<State | null>(null), [lost, setLost] = useState(''), [coins, setCoins] = useState<PickCoin[]>([]), [busy, setBusy] = useState<string | null>(null), [error, setError] = useState<{ in: string; text: string } | null>(null)
  const [test, setTest] = useState<Test | null>(null), [mode, setMode] = useState('rehearse'), [sure, setSure] = useState(false), [draft, setDraft] = useState<string | null>(null), [t, setT] = useState({ side: 'buy', coin: '', amount: '', reason: '' }), [rehearsed, setRehearsed] = useState<any>(null)
  const load = useCallback(() => call('state').then((x) => { setS(x); setLost('') }, (e) => setLost(e.message)), [])
  useEffect(() => { load(); call('coins', {}).then(setCoins, () => {}); const i = setInterval(load, 4000); return () => clearInterval(i) }, [load])
  const act: Act = async (label, run) => { setBusy(label); setError(null); try { await run() } catch (e: any) { setError({ in: label, text: e.message }) } setBusy(null); load() }
  const oops = (label: string) => error?.in === label && <p className="bad" role="alert">{error.text}</p>
  if (!s) return <main className="wrap page"><h1>{lost ? 'The desk does not answer' : 'Opening the desk…'}</h1>{lost && <p>{lost}</p>}</main>
  const st = s.status, on = s.running, real = s.pen !== null && s.pen === s.real, worth = st ? Number(st.ethInPen) + st.holdings.reduce((x, h) => x + Number(h.sellsNowForEth ?? 0), 0) : 0, start = Number(s.startEth ?? 0)
  const mine: PickCoin[] = (st?.holdings ?? []).map((h) => ({ address: h.address, symbol: h.symbol, name: coins.find((c) => c.address === h.address)?.name ?? h.symbol })), names = s.pens.filter((p) => p.startsWith('practice:')).map((p) => p.slice(9))
  const savePlan = (plan: unknown) => act('plan', async () => { await call('plan', { plan }); setDraft(null); setTest(null) }), fixed = s.plan && (s.plan.coins || s.plan.target)
  const trade = (send: boolean) => act('trade', async () => { const r = await call('trade', { ...t, coin: t.coin || mine[0]?.address, send }); if (send) { setRehearsed(null); setT({ ...t, amount: '', reason: '' }) } else setRehearsed(r) })
  const field = (k: keyof typeof t) => ({ value: t[k], onChange: (e: any) => { setRehearsed(null); setT({ ...t, [k]: e.target.value }) } })
  return <>
    <header className="top"><span className="brand"><img src="/mark.svg" alt="" width="26" height="26" /><span><b>INK</b>gentic desk</span></span>
      <span className="where">Runs on this computer only</span>
      {s.pens.length > 0 && <label className="penpick"><span className="sr">Pen</span><select value={s.pen ?? ''} onChange={(e) => act('pen', () => call('pen', { pen: e.target.value }))}>{s.pens.map((p) => <option key={p} value={p}>{penName(p)}</option>)}</select></label>}</header>
    <main className="wrap page desk">
      {lost && <p className="note bad" role="alert">{lost}</p>}{oops('pen')}
      {!s.pen ? <section className="narrowform"><h1>Start with a practice pen</h1><NewPractice coins={coins} taken={names} act={act} busy={busy} done={() => {}} />{oops('practice')}</section> : <>
        <div className="deskhead"><div><h1>{st?.name ?? penName(s.pen)}</h1><p className="lead">{real ? 'A real pen on Ink. Its trades cost real money.' : 'A practice pen. The money is pretend, the prices are real.'}</p></div>
          {st && <p className="figure small">{e4(worth)} ETH<small>{start ? `${e4((((worth / start) - 1) * 100).toFixed(2), true)}% since it started with ${e4(start)}` : 'in ETH and coins, if sold now'}</small></p>}</div>
        {s.error && <p className="bad" role="alert">{s.error}</p>}

        {s.waiting.length > 0 && <section className="note asks" aria-live="assertive"><h2>Your agent asks</h2>{s.waiting.map((w) => <div key={w.id}><p><b>{w.side === 'buy' ? `Buy ${w.symbol} for ${w.amount} ETH` : `Sell ${w.amount} of its ${w.symbol}`}</b><q>{w.reason}</q></p><span><button className="btn" disabled={!!busy} onClick={() => act('answer', () => call('answer', { id: w.id, yes: true }))}>Yes, trade</button><button className="btn line" disabled={!!busy} onClick={() => act('answer', () => call('answer', { id: w.id, yes: false }))}>No</button></span></div>)}{oops('answer')}<p className="fine">A question closes after ten minutes, because the price moves on.</p></section>}

        <div className="deskgrid">
          <section><h2>The plan</h2>
            {s.plan ? <><pre tabIndex={0}><code>{JSON.stringify(s.plan, null, 2)}</code></pre>
              <div className="runbar">{on ? <><p role="status"><b>{{ rehearse: 'Dry run', ask: 'Running, asks first', send: 'Running by itself' }[on.mode]}</b> since {time(on.since)}{on.last ? `, last look ${time(on.last)}` : ''}</p><button className="btn stop" onClick={() => act('stop', () => call('stop', {}))}>Stop</button></>
                : <><label>When a rule fires<select value={mode} onChange={(e) => { setMode(e.target.value); setSure(false) }}><option value="rehearse">Only write down what it would do</option><option value="ask">Ask me first</option><option value="send">Trade by itself</option></select></label>
                  {mode === 'send' && real && <label className="tick"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /><span>It may trade real money from this pen, inside its limits.</span></label>}
                  <button className="btn" disabled={!!busy || (mode === 'send' && real && !sure)} onClick={() => act('start', () => call('start', { mode, realMoney: sure }))}>Start</button></>}
                {fixed && <button className="btn line" disabled={!!busy} onClick={() => act('test', async () => setTest(await call('test', { plan: s.plan, days: 30, eth: Math.max(0.05, worth) })))}>{busy === 'test' ? 'Reading old prices…' : 'Test on the last 30 days'}</button>}</div>{oops('start')}{oops('stop')}{oops('test')}</> : <p>There is no plan yet. Make one here, then let it run.</p>}
            {test && <div className="sheet pad2"><Outcome r={test} /><button className="text" onClick={() => setTest(null)}>Close the test</button></div>}
            <details open={!s.plan}><summary>{s.plan ? 'Make another plan' : 'Make a plan'}</summary>{mine.length > 0 && <PlanForm key={s.pen} live coins={mine} submit="Save this plan" busy={!!busy} onPlan={savePlan} />}</details>
            <details onToggle={(e) => { if (e.currentTarget.open && draft === null) setDraft(JSON.stringify(s.plan ?? { coins: [] }, null, 2)) }}><summary>Write it as text</summary><form className="planform" onSubmit={(e) => { e.preventDefault(); let p: unknown; try { p = JSON.parse(draft ?? '') } catch { return setError({ in: 'plan', text: 'This is not valid JSON.' }) } savePlan(p) }}><label>Plan<textarea className="mono" rows={10} spellCheck={false} value={draft ?? ''} onChange={(e) => setDraft(e.target.value)} /></label><button className="btn" disabled={!!busy}>Save this plan</button></form></details>{oops('plan')}
          </section>
          <section><h2>In the pen</h2>
            {!st ? <p className="wait">Reading the pen…</p> : <><dl className="facts"><div><dt>ETH</dt><dd>{e4(st.ethInPen)}</dd></div><div><dt>Left to spend today</dt><dd>{e4(st.leftTodayEth)}</dd></div><div><dt>Booked by its sales</dt><dd className={Number(st.bookedResultEth) < 0 ? 'bad' : ''}>{e4(st.bookedResultEth, true)}</dd></div>{st.agentGasEth !== null && <div><dt>Agent’s ETH for network fees</dt><dd>{e4(st.agentGasEth)}</dd></div>}{st.stopped && <div><dt>Cap</dt><dd className="bad">On, the owner stopped this pen</dd></div>}</dl>
              <div className="scroll"><table className="ledger"><thead><tr><th>Coin</th><th className="n">Paid, ETH</th><th className="n">Sells for</th><th className="n">Result</th></tr></thead><tbody>{st.holdings.map((h) => <tr key={h.address}><th scope="row">{h.symbol}</th><td className="n">{Number(h.held) ? e4(h.paidEth) : ''}</td><td className="n">{Number(h.held) ? h.sellsNowForEth === null ? 'No price' : e4(h.sellsNowForEth) : 'None held'}</td><td className={`n ${(h.resultPct ?? 0) < 0 ? 'bad' : ''}`}>{h.resultPct === null ? '' : `${e4(h.resultPct.toFixed(1), true)}%`}</td></tr>)}</tbody></table></div></>}
            <details><summary>Trade by hand</summary><form className="planform" onSubmit={(e) => { e.preventDefault(); trade(!!rehearsed) }}>
              <div className="row"><label>Do<select {...field('side')}><option value="buy">Buy</option><option value="sell">Sell</option></select></label><label>Coin<select {...field('coin')}>{mine.map((c) => <option key={c.address} value={c.address}>{c.symbol}</option>)}</select></label><label>{t.side === 'buy' ? 'ETH to spend' : 'How much'}<input {...field('amount')} placeholder={t.side === 'buy' ? '0.01' : '50% or all'} /></label></div>
              <label>Reason<input {...field('reason')} maxLength={160} />{real && <small>Public on Ink for good.</small>}</label>
              {rehearsed && <p className="note" role="status">Pays {rehearsed.pay}, expects {rehearsed.expect}, at least {rehearsed.atLeast}.</p>}
              <button className="btn" disabled={!!busy || !t.amount || !t.reason}>{rehearsed ? (real ? 'Trade with real money' : 'Trade') : 'Check the trade'}</button></form>{oops('trade')}</details>
            <h2>What happened</h2><ol className="notes" aria-label="Notes, newest first">{s.notes.map((n, i) => <li key={`${n.at}${i}`}><time>{time(n.at)}</time><span>{n.text}</span></li>)}{!s.notes.length && <li><span>Nothing yet.</span></li>}</ol>
          </section></div>
        <section><h2>Ledger</h2>{s.ledger?.length ? <div className="scroll"><table className="ledger"><thead><tr><th>When</th><th>Trade</th><th className="n">ETH</th><th className="n">Result</th></tr></thead><tbody>{s.ledger.map((l, i) => <tr key={i}><td>{new Date(l.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td><td>{l.did[0].toUpperCase() + l.did.slice(1)} {l.symbol}<q>{l.reason}</q></td><td className="n">{e4(l.eth)}</td><td className={`n ${Number(l.resultEth) < 0 ? 'bad' : ''}`}>{l.did === 'bought' ? '' : e4(l.resultEth, true)}</td></tr>)}</tbody></table></div> : <p>No trades yet.</p>}</section>
        <details><summary>Make another practice pen</summary><div className="narrowform"><NewPractice coins={coins} taken={names} act={act} busy={busy} done={() => {}} />{oops('practice')}</div></details></>}
    </main></>
}
createRoot(document.getElementById('root')!).render(<StrictMode><Desk /></StrictMode>)
