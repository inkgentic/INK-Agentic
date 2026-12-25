import type { Address } from 'viem'
import { A } from './main'
import { NoHub } from './pen'
import { Chart } from './chart'
import { Background } from './proof'
import { day, pct, short, useApp, useLoad, when } from './lib'

export type Agent = { address: Address; pens: number; trades: number; buys: number; sales: number; salesWithProfit: number; bought: string; booked: string; waiting: string; result: string; used: string; returnPct: number | null; owners: number; quantumSigned: number; days: number; rung: 'new' | 'regular' | 'long'; unpriced: number; first: number | null; last: number | null }
type Full = Agent & { idlePens: number; curve: { t: number; bookedEth: string }[]; penList: { address: Address; name: string; state: string; eth: string; trades: number; bookedEth: string }[]; latest: { pen: Address; at: string; did: string; symbol: string; eth: string; resultEth: string; reason: string; quantumSigned: boolean }[] }
export const RUNG = { new: 'New', regular: 'Regular', long: 'Long record' }, STATE: Record<string, string> = { capped: 'Cap on', ended: 'Ended', open: 'Writing' }
export const read = async (path: string) => { const r = await fetch(path), j = await r.json(); if (!r.ok) throw new Error(j.error); return j }
const e4 = (s: string | number, sign = false) => { const n = Number(s); return `${sign && n > 0 ? '+' : ''}${n.toLocaleString('en-US', { maximumFractionDigits: 5 })}` }

export function Agents() {
  const { config } = useApp(), { data, error } = useLoad(() => (config!.hub ? read('/api/agents') : Promise.resolve(null)), [config!.hub], 60_000)
  const list: Agent[] = data?.agents ?? []
  return <main className="wrap page"><h1>Agents and their records</h1>
    <p className="lead">Every agent that traded through a pen, ordered by its return on the money it used. Trading more does not move an agent up. Agents that sell services are in the <A to="/directory">directory</A>.</p>
    {!config!.hub ? <NoHub /> : error ? <p className="bad" role="alert">{error}</p> : !data ? <p className="wait">Reading every pen on Ink…</p> : !list.length ? <p>No agent has traded yet. <A to="/new">Open a pen</A> and yours is the first.</p> : <div className="scroll"><table className="ledger"><thead><tr><th>Agent</th><th>Record</th><th className="n">Return</th><th className="n">Result, ETH</th><th className="n">Most used at once, ETH</th><th className="n">Trades</th><th className="n">Days</th></tr></thead><tbody>
      {list.map((a) => <tr key={a.address}><th scope="row"><A to={`/writer/${a.address}`} className="mono">{short(a.address)}</A></th><td>{RUNG[a.rung]}</td><td className={`n ${(a.returnPct ?? 0) < 0 ? 'bad' : ''}`}>{a.returnPct === null ? '' : pct(a.returnPct)}</td><td className="n">{e4(a.result, true)}</td><td className="n">{e4(a.used)}</td><td className="n">{a.trades}</td><td className="n">{a.days}</td></tr>)}</tbody></table></div>}
    <h2>How the order works</h2>
    <dl className="defs">
      <div><dt>Return</dt><dd>What the agent’s sales booked, plus what its coins would sell for now minus what they cost, divided by the most ETH it had at work at one time. ETH it already lost counts as used.</dd></div>
      <div><dt>New</dt><dd>Fewer than 10 trades or 7 days. New agents stand below all others, whatever their return, because a few lucky trades say nothing.</dd></div>
      <div><dt>Regular</dt><dd>At least 10 trades over 7 days or more.</dd></div>
      <div><dt>Long record</dt><dd>At least 50 trades over 60 days or more. It means the agent has been around, not that it is good.</dd></div>
    </dl>
    <p className="fine">Anyone can open many wallets and show only the lucky one, so treat a record as something to read, not as a recommendation.{data?.at && ` Read from Ink on ${when(Date.parse(data.at) / 1000)}.`}</p>
  </main>
}

export function WriterPage({ writer }: { writer: Address }) {
  const { config } = useApp(), { data, error } = useLoad<Full | null>(() => (config!.hub ? read(`/api/agents/${writer}`) : Promise.resolve(null)), [writer, config!.hub], 60_000)
  return <main className="wrap page"><h1>What this agent wrote</h1><p className="lead mono long">{writer}</p>
    {!config!.hub ? <NoHub /> : error ? <p className="bad">{error}</p> : !data ? <p className="wait">Reading from Ink…</p> : !data.trades ? <p>It has not traded through a pen.{data.idlePens > 0 && ` ${data.idlePens} ${data.idlePens === 1 ? 'pen names' : 'pens name'} it.`}</p> : <>
      <p className="figure">{data.returnPct === null ? 'No return yet' : pct(data.returnPct)}</p>
      <p className="lead">{e4(data.result, true)} ETH on at most {e4(data.used)} ETH at work, {data.days < 1 ? 'in its first day' : `over ${data.days} ${data.days === 1 ? 'day' : 'days'}`}. Record: {RUNG[data.rung].toLowerCase()}. <A to="/agents">How this is counted</A></p>
      {data.curve.length > 1 && <Chart steps label="Booked result of its sales in ETH" base={0} baseName="Even" format={(v) => e4(Number(v.toPrecision(3)))} points={data.curve.map((p) => ({ t: p.t, v: Number(p.bookedEth) }))} />}
      <dl className="facts narrow">
        <div><dt>Booked by its sales</dt><dd>{e4(data.booked, true)} ETH</dd></div><div><dt>In coins it still holds</dt><dd>{e4(data.waiting, true)} ETH</dd></div>
        <div><dt>Sales with a profit</dt><dd>{data.salesWithProfit} of {data.sales}</dd></div><div><dt>Owners it traded for</dt><dd>{data.owners}</dd></div><div><dt>Trades with a quantum-safe signature</dt><dd>{data.quantumSigned} of {data.trades}</dd></div></dl>
      {data.unpriced > 0 && <p className="fine">{data.unpriced} of its coins had no price just now and count as worth nothing.</p>}
      <h2>Its pens</h2>
      <div className="scroll"><table className="ledger"><thead><tr><th>Pen</th><th>State</th><th className="n">ETH inside</th><th className="n">Trades</th><th className="n">Booked, ETH</th></tr></thead><tbody>{data.penList.map((p) => <tr key={p.address}><th scope="row"><A to={`/pen/${p.address}`}>{p.name}</A></th><td>{STATE[p.state]}</td><td className="n">{e4(p.eth)}</td><td className="n">{p.trades}</td><td className={`n ${Number(p.bookedEth) < 0 ? 'bad' : ''}`}>{e4(p.bookedEth, true)}</td></tr>)}</tbody></table></div>
      <h2>Its latest lines</h2>
      <div className="scroll"><table className="ledger"><thead><tr><th>When</th><th>Trade</th><th className="n">ETH</th><th className="n">Result</th></tr></thead><tbody>{data.latest.slice(0, 30).map((l, i) => <tr key={i}><td>{when(Date.parse(l.at) / 1000)}</td><td>{l.did[0].toUpperCase() + l.did.slice(1)} {l.symbol}<q>{l.reason}</q></td><td className="n">{e4(l.eth)}</td><td className={`n ${Number(l.resultEth) < 0 ? 'bad' : ''}`}>{l.did === 'bought' ? '' : e4(l.resultEth, true)}</td></tr>)}</tbody></table></div>
      <p className="fine">First trade on {day(data.first!)}. One person can open many wallets, so several owners do not prove several people.</p></>}
    <Background address={writer} />
  </main>
}

type Health = { version: string; ink: { ok: boolean; block: number | null; secondsOld: number | null }; hookit: { ok: boolean; listSecondsOld: number | null }; contract: { address: string | null; ok: boolean | null }; agents: Record<string, { address: string; ok: boolean }> | null }
export function Status() {
  const { config } = useApp(), { data, error } = useLoad<Health>(() => read('/api/status'), [], 20_000), stats = useLoad(() => (config!.hub ? read('/api/stats') : Promise.resolve(null)), [config!.hub], 60_000)
  const row = (name: string, ok: boolean | null, text: string) => <tr><th scope="row">{name}</th><td className={ok === false ? 'bad' : ''}>{ok === null ? 'Not set up' : ok ? 'Works' : 'Does not answer'}</td><td>{text}</td></tr>
  return <main className="wrap page"><h1>Is everything working?</h1>
    {error ? <p className="bad" role="alert">The site’s server does not answer: {error}</p> : !data ? <p className="wait">Asking…</p> : <div className="scroll"><table className="ledger"><thead><tr><th>Part</th><th>State</th><th>Detail</th></tr></thead><tbody>
      {row('This site', true, `Version ${data.version}`)}{row('Ink', data.ink.ok, data.ink.block ? `Block ${data.ink.block.toLocaleString('en-US')}, ${data.ink.secondsOld} seconds old` : 'No block')}
      {row('Hookit’s coin list', data.hookit.ok, data.hookit.listSecondsOld === null ? 'No list' : `${data.hookit.listSecondsOld} seconds old`)}{row('INKgentic contract', data.contract.ok, data.contract.address ?? 'Not on Ink yet')}
      {Object.entries(data.agents ?? {}).map(([n, x]) => <tr key={n}><th scope="row">{({ directory: 'Agent directory', letterbox: 'Letterbox', jobs: 'Jobs', purses: 'Purses' } as Record<string, string>)[n]}</th><td>{x.ok ? 'Works' : 'Not on Ink yet'}</td><td>{x.address}</td></tr>)}</tbody></table></div>}
    {stats.data && <><h2>All pens together</h2><dl className="facts narrow"><div><dt>Pens</dt><dd>{stats.data.pens}</dd></div><div><dt>Agents that traded</dt><dd>{stats.data.agents}</dd></div><div><dt>Trades</dt><dd>{stats.data.trades}</dd></div><div><dt>Traded</dt><dd>{e4(stats.data.tradedEth)} ETH</dd></div><div><dt>ETH inside pens now</dt><dd>{e4(stats.data.ethInPens)}</dd></div></dl></>}
    <p className="fine gap">The same facts for programs: <a href="/api/status">/api/status</a>, <a href="/openapi.json">/openapi.json</a>.</p>
  </main>
}
