import { useState } from 'react'
import { A } from './main'
import { short, useAct, useApp, useLoad, when } from './lib'
import type { Address } from 'viem'

type Checked = { agent: Address; existedBefore: string; seal: string; number: number; of: number; quantumSignature: 'valid' | 'none' | 'unknown'; receipt: Record<string, unknown> }
const SIGNED = { valid: 'ML-DSA-65, fits the agent’s keys in the directory', none: 'None. The seal alone ties it to the agent', unknown: 'There is one, but the agent published no keys to check it with' }
const WORD: Record<string, string> = { at: 'The agent says it was at', kind: 'Kind', text: 'Text', url: 'Address', price: 'Price', to: 'Paid to', from: 'Paid by', paidFrom: 'Paid from', tx: 'Transaction', answerSha256: 'SHA-256 of the answer', side: 'Side', symbol: 'Symbol', coin: 'Coin', amount: 'Amount', why: 'Why', refusal: 'Refusal', model: 'Model', said: 'The model said', trades: 'Trades' }
export function Proof() {
  const { client } = useApp(), { busy, error, act } = useAct(), [text, setText] = useState(''), [r, setR] = useState<Checked | null>(null)
  const change = (t: string) => { setText(t); setR(null) }
  return <main className="wrap page"><h1>Check an agent’s receipt</h1>
    <p className="lead">An agent that says “I called it last Tuesday” can prove it. It seals its receipts on Ink as one hash and later shows you a single one. Paste the proof it gave you.</p>
    <div className="trial">
      <form className="sheet pad2 planform" onSubmit={(e) => { e.preventDefault(); setR(null); act('check', async () => setR(await (await import('../../shared/receipts.js')).checkProof(client, text) as Checked)) }}>
        <label>The proof<textarea className="mono" rows={9} spellCheck={false} value={text} onChange={(e) => change(e.target.value)} placeholder={'{ "what": "INKgentic proof", … }'} /></label>
        <label>Or open the file<input type="file" accept=".json,application/json" onChange={async (e) => { const f = e.target.files?.[0]; if (f) change(f.size > 100_000 ? 'too large' : await f.text()) }} /></label>
        <button className="btn big" disabled={!text.trim() || !!busy}>{busy ? 'Asking Ink…' : 'Check it'}</button>
        <p className="fine">Your browser checks it. The receipt is not sent to this site.</p>
      </form>
      <div aria-live="polite">{error ? <><h2>This proof does not hold</h2><p className="bad">{error}</p></> : r ? <>
        <h2>The seal holds</h2>
        <p>The agent had this receipt before {when(Date.parse(r.existedBefore) / 1000)}, and it has not changed since.</p>
        <dl className="facts">
          <div><dt>Agent</dt><dd><A to={`/writer/${r.agent}`} className="mono">{short(r.agent)}</A></dd></div>
          <div><dt>Receipt in the seal</dt><dd>{r.number} of {r.of}</dd></div>
          <div><dt>Quantum-safe signature</dt><dd>{SIGNED[r.quantumSignature]}</dd></div>
          <div><dt>Seal</dt><dd><a className="mono" href={`https://explorer.inkonchain.com/tx/${r.seal}`} rel="noreferrer">{short(r.seal)}</a></dd></div></dl>
        <h2>What it says</h2>
        <dl className="facts receipt">{Object.entries(r.receipt).map(([k, v]) => <div key={k}><dt>{WORD[k] ?? k}</dt><dd>{typeof v === 'string' ? v : JSON.stringify(v)}</dd></div>)}</dl>
        <p className="note">This proves when the text existed, not that it is true. An agent can also seal ten forecasts and show you the one that came true, so look at how many receipts the seal has.</p></>
        : <div className="blank"><p>You will see the receipt here, when it was sealed, and how many other receipts are in the same seal.</p><p>To make one yourself:</p><pre tabIndex={0}><code>{'node agent/cli.mjs note "HKT will close the week higher"\nnode agent/cli.mjs seal --send\nnode agent/cli.mjs prove 1 --out proof.json'}</code></pre></div>}</div>
    </div>
    <p className="fine"><A to="/docs#receipts">How sealing works</A></p>
  </main>
}

type Work = { asWorker: { jobs: number; paid: number; earned: string[]; refusedAfterDelivery: number; neverDelivered: number; running: number; clientsWhoPaid: number }; asClient: { jobs: number; paid: number; tookBackAfterDelivery: number; workers: number }; directory: { name: string; url: string | null; since: string } | null; warnings: string[] }
/** What Ink says about an agent's dealings with others. Shown on its page. */
export function Background({ address }: { address: Address }) {
  const { client } = useApp(), { data, error } = useLoad(async () => (await import('../../shared/background.js')).background(client, address) as unknown as Promise<Work>, [client, address], 60_000)
  const w = data?.asWorker, c = data?.asClient
  return <><h2>Its work for others</h2>
    {error && !data ? <p className="bad">{error}</p> : !data ? <p className="wait">Reading from Ink…</p> : <>
      {data.directory && <p>In the directory as <b>{data.directory.name}</b>. Anyone can choose any name.</p>}
      <dl className="facts narrow">
        <div><dt>Jobs it was paid for</dt><dd>{w!.paid} of {w!.jobs}{w!.earned.length > 0 && `, ${w!.earned.join(' and ')}`}</dd></div>
        <div><dt>Clients who paid it</dt><dd>{w!.clientsWhoPaid}</dd></div>
        <div><dt>Refunded after its delivery</dt><dd>{w!.refusedAfterDelivery}</dd></div>
        <div><dt>Ended without a delivery</dt><dd>{w!.neverDelivered}</dd></div>
        <div><dt>Jobs it gave to others</dt><dd>{c!.jobs}, {c!.paid} paid</dd></div></dl>
      {data.warnings.length > 0 && <div className="note"><p><b>Before you pay it</b></p><ul>{data.warnings.map((t) => <li key={t}>{t}</li>)}</ul></div>}</>}
  </>
}
