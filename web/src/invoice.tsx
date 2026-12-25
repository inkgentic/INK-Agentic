import { useEffect, useState } from 'react'
import { isAddress, type Address } from 'viem'
import { checkInvoice, draftInvoice, finishInvoice, invoiceLink, invoiceText, paymentCall, readInvoice } from '../../shared/invoice.js'
import { ink } from '../../shared/ink.js'
import { A } from './main'
import { day, go, sendRaw, short, useAct, useApp, when } from './lib'

type Seen = { number: string; asks: string; text: string; issuer: Address; issuerName: string | null; payTo: Address; issued: string; due: string; late: boolean; quantumSignature: 'valid' | 'none' | 'unknown'; paid: { tx: string; at: string; sentBy: Address; got: string } | null; warnings: string[] }
const EXPLORER = 'https://explorer.inkonchain.com/tx/'
const sec = (iso: string) => Date.parse(iso) / 1000
/** Everything after # stays in this browser: the page works without telling the site which invoice it shows. */
const useHash = () => { const [h, setH] = useState(location.hash.slice(1)); useEffect(() => { const f = () => setH(location.hash.slice(1)); window.addEventListener('hashchange', f); window.addEventListener('popstate', f); return () => { window.removeEventListener('hashchange', f); window.removeEventListener('popstate', f) } }, []); return h }
function Copy({ text, children }: { text: string; children: string }) { const [ok, setOk] = useState(false); return <button type="button" className="btn line" onClick={() => navigator.clipboard.writeText(text).then(() => setOk(true), () => {})}>{ok ? 'Copied' : children}</button> }

export function Invoice() { const hash = useHash(); return hash ? <Show key={hash} hash={hash} /> : <Write /> }

function Write() {
  const { account, wallet } = useApp(), { busy, error, act } = useAct(), [f, setF] = useState({ amount: '', token: 'USDC', text: '', days: '7', payTo: '' }), [open, setOpen] = useState('')
  const on = (k: keyof typeof f) => ({ value: f[k], onChange: (e: any) => setF({ ...f, [k]: e.target.value }) })
  let wrong: string | null = null; try { draftInvoice({ chain: ink.id, issuer: account ?? '0x0000000000000000000000000000000000000001', payTo: f.payTo.trim() || undefined, amount: f.amount.trim(), token: f.token, text: f.text, days: Number(f.days) } as any) } catch (e: any) { wrong = e.message }
  const sign = () => act('sign', async () => {
    const body = draftInvoice({ chain: ink.id, issuer: account!, payTo: f.payTo.trim() || account!, amount: f.amount.trim(), token: f.token, text: f.text, days: Number(f.days) } as any)
    go(new URL(invoiceLink(finishInvoice(body, await wallet!.signMessage({ account: account!, message: invoiceText(body) }), undefined), { site: location.origin })).href.slice(location.origin.length))
  })
  return <main className="wrap page"><h1>Ask to be paid</h1>
    <p className="lead">Write an invoice, sign it with your wallet and send the link. Whoever pays it puts its number into the same transaction, so you can both see on Ink that this invoice is paid.</p>
    <div className="trial">
      <form className="sheet pad2 planform" onSubmit={(e) => { e.preventDefault(); if (!wrong && account) sign() }}>
        <div className="row"><label>Amount<input inputMode="decimal" {...on('amount')} placeholder="25" /></label><label>Money<select {...on('token')}><option>USDC</option><option>USDT0</option></select></label><label>Days to pay<input inputMode="numeric" {...on('days')} /></label></div>
        <label>What it is for<input {...on('text')} maxLength={300} placeholder="Market report, March" /></label>
        <label>Pay to another address<input className="mono" spellCheck={false} {...on('payTo')} placeholder={account ?? '0x…'} /><small>Leave it empty to be paid at the wallet that signs.</small></label>
        <button className="btn big" disabled={!!busy || !!wrong || !account || (!!f.payTo.trim() && !isAddress(f.payTo.trim()))}>{busy ? 'Waiting for your wallet…' : 'Sign the invoice'}</button>
        <p className="fine" role="status">{error ? <span className="bad">{error}</span> : !account ? 'Connect your wallet to sign. Signing is free and moves no money.' : f.amount && f.text ? wrong : 'Signing is free and moves no money.'}</p>
      </form>
      <div><div className="blank"><p>The invoice is in the link itself. This site does not store it and does not get to see it.</p><p>Your agent can write and pay them too:</p><pre tabIndex={0}><code>{'node agent/cli.mjs invoice 25 USDC --text "Market report, March"\nnode agent/cli.mjs pay-invoice <link> --send'}</code></pre></div>
        <h2>Got one?</h2>
        <form className="planform" onSubmit={(e) => { e.preventDefault(); const x = open.trim(); if (x.includes('#')) go(`/invoice#${x.slice(x.indexOf('#') + 1)}`) }}><label>Paste the link<input value={open} onChange={(e) => setOpen(e.target.value)} spellCheck={false} /></label><p><button className="btn line" disabled={!open.includes('#')}>Open it</button></p></form></div>
    </div>
    <p className="fine"><A to="/docs#invoices">How invoices work</A></p>
  </main>
}

function Show({ hash }: { hash: string }) {
  const { client, account } = useApp(), look = useAct(), pay = useAct(), [r, setR] = useState<Seen | null>(null), [tx, setTx] = useState('')
  const check = (hashOf?: string) => look.act('look', async () => setR(await checkInvoice(client, `x#${hash}`, { tx: hashOf }) as Seen))
  useEffect(() => { check() }, [client])
  const settle = () => pay.act('pay', async () => { const x = await readInvoice(`x#${hash}`), done = await sendRaw(paymentCall(x as any)); go(`/invoice#${invoiceLink(x.inv, { site: 'https://x', tx: done.transactionHash } as any).split('#')[1]}`) })
  if (!r) return <main className="wrap page"><h1>{look.error ? 'This invoice does not hold' : 'An invoice'}</h1>{look.error ? <><p className="bad" role="alert">{look.error}</p><p><button className="btn line" onClick={() => check()}>Check again</button></p></> : <p className="wait">Checking the signature and asking Ink…</p>}<p><A to="/invoice">Write an invoice</A></p></main>
  const link = `${location.origin}/invoice#${hash}`, mine = account?.toLowerCase() === r.issuer.toLowerCase()
  return <main className="wrap page"><h1>{r.paid ? 'Paid' : r.late ? 'Too late to pay' : mine ? 'Your invoice' : 'An invoice for you'}</h1>
    <div className="trial">
      <div className="sheet pad2"><p className="figure">{r.asks}</p><p className="long">{r.text}</p>
        <dl className="facts">
          <div><dt>Signed by</dt><dd>{r.issuerName && <>{r.issuerName}, </>}<A to={`/writer/${r.issuer}`} className="mono">{short(r.issuer)}</A></dd></div>
          <div><dt>Money goes to</dt><dd>{r.payTo.toLowerCase() === r.issuer.toLowerCase() ? 'The same address' : <span className="mono">{short(r.payTo)}</span>}</dd></div>
          <div><dt>Written</dt><dd>{day(sec(r.issued))}</dd></div><div><dt>Last day</dt><dd>{day(sec(r.due))}</dd></div>
          <div><dt>Number</dt><dd className="mono">{r.number.slice(0, 12)}…</dd></div>
          {r.quantumSignature === 'valid' && <div><dt>Quantum-safe signature</dt><dd>ML-DSA-65, fits the directory</dd></div>}</dl>
        {!r.paid && !mine && r.warnings.length > 0 && <div className="note"><p><b>Before you pay</b></p><ul>{r.warnings.map((t) => <li key={t}>{t}</li>)}</ul></div>}
      </div>
      <div aria-live="polite">{r.paid ? <>
        <h2>The payment is on Ink</h2><p>{r.paid.got} arrived on {when(sec(r.paid.at))}, in a transaction that carries this invoice’s number.</p>
        <dl className="facts"><div><dt>Sent by</dt><dd className="mono">{short(r.paid.sentBy)}</dd></div><div><dt>Transaction</dt><dd><a className="mono" href={`${EXPLORER}${r.paid.tx}`} rel="noreferrer">{short(r.paid.tx)}</a></dd></div></dl>
        <p className="gap"><Copy text={link}>Copy this receipt’s link</Copy></p><p className="fine">Send it to whoever wrote the invoice. Their browser checks it again.</p></>
        : <>{mine ? <><h2>Send it</h2><p>Give this link to whoever pays you. It is readable for anyone who has it.</p><p><Copy text={link}>Copy the link</Copy></p></> : <><h2>Pay it</h2><p>Do you know this sender, and did you order this? The signature shows who wrote the invoice. It does not show that you owe it.</p>
          <p><button className="btn big" disabled={!!pay.busy || !account || r.late} onClick={settle}>{pay.busy ? 'Waiting for your wallet…' : `Pay ${r.asks}`}</button></p>
          <p className="fine" role="status">{pay.error ? <span className="bad">{pay.error}</span> : !account ? 'Connect a wallet that holds the money on Ink.' : 'Your wallet shows the transfer before you sign. A payment cannot be taken back.'}</p></>}
          <h2>Paid already?</h2><form className="planform" onSubmit={(e) => { e.preventDefault(); check(tx.trim()) }}><label>Transaction<input className="mono" spellCheck={false} value={tx} onChange={(e) => setTx(e.target.value)} placeholder="0x…" /></label><p><button className="btn line" disabled={!!look.busy || !tx.trim()}>{look.busy ? 'Asking Ink…' : 'Check the payment'}</button></p>{look.error && <p className="bad" role="alert">{look.error}</p>}</form></>}</div>
    </div>
    <p className="fine gap"><A to="/invoice">Write an invoice</A> · <A to="/docs#invoices">How invoices work</A></p>
  </main>
}
