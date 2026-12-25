import { StrictMode, useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/bodoni-moda/index.css'
import '@fontsource-variable/bodoni-moda/wght-italic.css'
import '@fontsource-variable/familjen-grotesk/index.css'
import '@fontsource/dm-mono/400.css'
import './style.css'
import { boot, connect, connectDemo, disconnect, go, short, useApp, usePath, wallets, type Found } from './lib'
import { HOOKIT, TOKEN } from '../../shared/ink.js'
import { Home } from './home'
import { Coins, NewPen } from './open'
import { PenPage, Pens, Deploy } from './pen'
import { Agents, Status, WriterPage } from './board'
import { Directory, PursePage, Purses } from './office'
import { Invoice } from './invoice'
import { Proof } from './proof'
import { Try } from './try'
import { Docs } from './docs'

export function A({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  return <a href={to} className={className} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(to) }}>{children}</a>
}
function Wallet() {
  const { account, config } = useApp(), box = useRef<HTMLDialogElement>(null)
  const [list, setList] = useState<Found[]>([]), [error, setError] = useState('')
  if (account) return <button className="btn line" onClick={disconnect} title="Disconnect">{short(account)}</button>
  const pick = async (w: Found) => { try { await connect(w); box.current?.close() } catch { setError(`${w.info.name} did not connect. Open it and try again.`) } }
  return <>
    <button className="btn" onClick={() => { if (config?.demo) return connectDemo(); setList(wallets()); setError(''); box.current?.showModal() }}>Connect wallet</button>
    <dialog ref={box} aria-label="Choose a wallet" onClick={(e) => e.target === box.current && box.current?.close()}>
      <div className="pad">
        <h3>Choose a wallet</h3>
        {list.map((w) => <button key={w.info.uuid} className="pick" onClick={() => pick(w)}>{/^data:image\//.test(w.info.icon) && <img src={w.info.icon} alt="" width="28" height="28" />}{w.info.name}</button>)}
        {!list.length && <p>No wallet found in this browser. Install a wallet that supports Ink, such as Kraken Wallet or Rabby, then reload this page.</p>}
        {error && <p className="bad" role="alert">{error}</p>}
        <button className="btn line" onClick={() => box.current?.close()}>Close</button>
      </div>
    </dialog>
  </>
}
export function Token() {
  const [copied, setCopied] = useState(false)
  return <section className="token" aria-label="INKGENT coin"><div className="wrap">
    <p><b>$INKGENT</b> <code className="long">{TOKEN}</code></p>
    <p><button type="button" className="text" onClick={() => navigator.clipboard.writeText(TOKEN).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy address'}</button><a href={`${HOOKIT}/token/${TOKEN}`} rel="noreferrer">View on Hookit</a></p>
    <p className="fine">The project’s coin on Ink. You do not need it to use a pen. Hookit takes a fee on each swap, and part of it goes to the coin’s creator. It can lose all its value.</p>
  </div></section>
}
function App() {
  const path = usePath(), { config, configError } = useApp(), [p] = path.split('?')
  useEffect(() => { document.title = ({ '/': 'INKgentic: give your agent a pen, keep the bottle', '/coins': 'Coins · INKgentic', '/new': 'Open a pen · INKgentic', '/pens': 'Pens · INKgentic', '/purses': 'Purses · INKgentic', '/directory': 'Agent directory · INKgentic', '/try': 'Try a plan · INKgentic', '/proof': 'Check a receipt · INKgentic', '/invoice': 'Invoices · INKgentic', '/agents': 'Agents · INKgentic', '/status': 'Status · INKgentic', '/docs': 'Docs · INKgentic' } as Record<string, string>)[p] ?? 'INKgentic' }, [p])
  const m = p.match(/^\/(pen|writer|purse)\/(0x[0-9a-fA-F]{40})$/)
  const page = p === '/' ? <Home /> : p === '/docs' ? <Docs /> : !config ? <main className="wrap page"><p>{configError ?? 'Loading…'}</p></main>
    : p === '/coins' ? <Coins /> : p === '/new' ? <NewPen /> : p === '/pens' ? <Pens /> : p === '/purses' ? <Purses /> : p === '/directory' ? <Directory /> : p === '/proof' ? <Proof /> : p === '/invoice' ? <Invoice /> : p === '/try' ? <Try /> : p === '/agents' ? <Agents /> : p === '/status' ? <Status /> : p === '/deploy' ? <Deploy />
    : m?.[1] === 'pen' ? <PenPage key={m[2]} pen={m[2] as `0x${string}`} /> : m?.[1] === 'purse' ? <PursePage key={m[2]} purse={m[2] as `0x${string}`} /> : m ? <WriterPage key={m[2]} writer={m[2] as `0x${string}`} />
    : <main className="wrap page"><h1>This page is blank.</h1><p>Nothing is written at this address. <A to="/">Go to the start page</A>.</p></main>
  return <>
    <a className="skip" href="#main">Skip to content</a>
    {config?.demo && <p className="demo">Demo on this computer. The coins and prices are copied from Ink; the money is pretend.</p>}
    <header className={p === '/' ? 'top over' : 'top'}>
      <A to="/" className="brand"><img src="/mark.svg" alt="" width="26" height="26" /><span><b>INK</b>gentic</span></A>
      <nav aria-label="Main">{[['/try', 'Try a plan'], ['/coins', 'Coins'], ['/pens', 'Pens'], ['/purses', 'Purses'], ['/agents', 'Agents'], ['/docs', 'Docs']].map(([to, t]) => <A key={to} to={to} className={p === to ? 'here' : ''}>{t}</A>)}<a href="https://github.com/inkgentic/INK-Agentic" rel="noreferrer">GitHub</a><a href="https://x.com/inkgentic" rel="noreferrer" aria-label="INKgentic on X">X</a></nav>
      <Wallet />
    </header>
    <div id="main">{page}</div>
    {p !== '/' && <Token />}
    <footer><div className="wrap">
      <p className="sign">Give your agent a pen.<br /><em>Keep the bottle.</em></p>
      <div><p>INKgentic runs on Ink and trades through Hookit’s router. It is an independent project, not made or endorsed by Ink, Kraken or Hookit.</p>
      <p>The contracts have had no outside audit. Most of these coins lose their value. Put in only what you can lose.</p>
      <p className="links"><A to="/docs">Docs</A><A to="/directory">Agent directory</A><A to="/invoice">Invoices</A><A to="/proof">Check a receipt</A><a href="/skill.md">Skill file for agents</a><a href="/openapi.json">API</a><A to="/status">Status</A><a href="https://github.com/inkgentic/INK-Agentic" rel="noreferrer">GitHub</a><a href="https://x.com/inkgentic" rel="noreferrer" aria-label="INKgentic on X">X</a><a href="https://www.hookit.fun/docs" rel="noreferrer">Hookit docs</a></p></div>
    </div></footer>
  </>
}
boot()
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
