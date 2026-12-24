import { useMemo, useState } from 'react'
import { fromCard, hasKey, newId, newMaster, NO_KEY, publicKey, readerKey, signingKey, toCode } from '../../shared/quantum.js'
import { isAddress, parseEther, parseEventLogs } from 'viem'
import { hubAbi, roundTrip } from '../../shared/ink.js'
import { A } from './main'
import { day, firstLeaf, go, keepSecret, loadCoins, pct, RULES, send, useAct, useApp, useLoad, usd, type Coin } from './lib'

export const Pic = ({ c }: { c: Pick<Coin, 'image' | 'symbol'> }) => {
  const [bad, setBad] = useState(false)
  return c.image && !bad ? <img className="pic" src={c.image} alt="" width="36" height="36" loading="lazy" onError={() => setBad(true)} /> : <span className="pic none" aria-hidden="true">{c.symbol.slice(0, 1)}</span>
}
const SORTS: [string, keyof Coin][] = [['Deepest pool', 'liquidity'], ['Most traded today', 'volume24h'], ['Biggest rise today', 'change24h'], ['Newest', 'launchedAt']]

function Cost({ c }: { c: Coin }) {
  const { client } = useApp(), { busy, error, act } = useAct(), [cost, setCost] = useState<number | null>(null)
  if (cost !== null) return <span className={cost > 10 ? 'bad' : ''}>{cost.toFixed(1)}%</span>
  if (error) return <span className="bad" title={error}>Refused</span>
  return <button className="text" disabled={!!busy} onClick={() => act('ask', async () => setCost((1 - (await roundTrip(client, { ...c, coin: c.address }, parseEther('0.01'))).kept) * 100))}>{busy ? 'Asking…' : 'Check'}</button>
}

export function Coins() {
  const { config } = useApp()
  const { data, error, reload } = useLoad(loadCoins, []), [q, setQ] = useState(''), [by, setBy] = useState<keyof Coin>('liquidity'), [picked, setPicked] = useState<string[]>([])
  const list = useMemo(() => (data ?? []).filter((c) => `${c.name} ${c.symbol} ${c.address}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => Number(b[by]) - Number(a[by])), [data, q, by])
  return <main className="wrap page">
    <h1>Coins a pen can trade</h1>
    <p className="lead">Hookit coins on Ink that trade against ETH, the 200 with the most liquidity. Anyone can launch one and call it anything, so check the address before you list it.</p>
    <div className="tools">
      <label>Search<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, symbol or address" /></label>
      <label>Order<select value={by} onChange={(e) => setBy(e.target.value as keyof Coin)}>{SORTS.map(([t, k]) => <option key={k} value={k}>{t}</option>)}</select></label>
    </div>
    {data && config?.listKey && <p className="fine">This list carries a valid ML-DSA-65 signature from key <span className="mono long">{config.listKey.slice(0, 16)}…</span>. Your browser checked it. <A to="/docs#quantum">What that means</A></p>}
    {error && <p className="bad" role="alert">{error} <button className="text" onClick={reload}>Try again</button></p>}
    {!data && !error && <p className="wait">Loading coins from Hookit…</p>}
    {data && <div className="scroll"><table className="ledger coins"><thead><tr><th><span className="sr">Pick</span></th><th>Coin</th><th className="n">Pool</th><th className="n">Traded today</th><th className="n">Today</th><th>Its rules</th><th className="n">Round trip, 0.01 ETH</th></tr></thead><tbody>
      {list.slice(0, 60).map((c) => <tr key={c.address}>
        <td><input type="checkbox" aria-label={`Pick ${c.symbol}`} checked={picked.includes(c.address)} disabled={!picked.includes(c.address) && picked.length >= 24} onChange={(e) => setPicked(e.target.checked ? [...picked, c.address] : picked.filter((x) => x !== c.address))} /></td>
        <th scope="row"><span className="coin"><Pic c={c} /><span>{c.symbol}<small>{c.name}</small></span></span></th>
        <td className="n">{usd(c.liquidity)}</td><td className="n">{usd(c.volume24h)}</td><td className={`n ${c.change24h < 0 ? 'bad' : ''}`}>{pct(c.change24h)}</td>
        <td className="tags">{c.rules.map((r) => RULES[r] ?? r).join(', ') || 'None'}</td><td className="n"><Cost c={c} /></td>
      </tr>)}
    </tbody></table></div>}
    {data && !list.length && <p>No coin matches “{q}”. Coins that trade against something other than ETH are not listed here.</p>}
    {list.length > 60 && <p className="fine">Showing 60 of {list.length}. Search to find the rest.</p>}
    {picked.length > 0 && <div className="tray"><span>{picked.length} {picked.length === 1 ? 'coin' : 'coins'} picked</span><A className="btn" to={`/new?coins=${picked.join(',')}`}>Open a pen with {picked.length === 1 ? 'it' : 'them'}</A></div>}
  </main>
}

/** Shows a new recovery code and asks for its last group back. */
export function NewCode({ code, last, setLast }: { code: string; last: string; setLast: (s: string) => void }) {
  const [copied, setCopied] = useState(false)
  return <div className="code">
    <p>Write this recovery code down, or keep it in a password manager. We never see it and cannot replace it.</p>
    <output className="mono">{code}</output>
    <p><button type="button" className="text" onClick={() => navigator.clipboard.writeText(code).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy the code'}</button></p>
    <label>Type its last 8 characters<input className="mono" value={last} onChange={(e) => setLast(e.target.value.trim().toUpperCase())} maxLength={8} spellCheck={false} autoComplete="off" /></label>
  </div>
}

const num = (s: string) => (/^\d*\.?\d{1,18}$/.test(s) ? parseEther(s) : null)
export function NewPen() {
  const { config, account } = useApp(), coins = useLoad(loadCoins, []), { busy, error, act } = useAct()
  const asked = useMemo(() => (new URLSearchParams(location.search).get('coins') ?? '').split(',').filter((x) => isAddress(x)), [])
  const [f, setF] = useState({ name: '', writer: '', fund: '0.05', perBuy: '0.005', perDay: '0.02', maxLoss: '0.02', sale: '30', days: '30' }), [list, setList] = useState<string[]>(asked)
  const [lock, setLock] = useState(true), [secret] = useState(() => ({ master: newMaster(), id: newId() })), code = useMemo(() => toCode(secret.master), [secret]), [last, setLast] = useState('')
  const agent = useMemo(() => fromCard(f.writer) as { address: `0x${string}`; key: { id: `0x${string}`; root: `0x${string}` } } | null, [f.writer]), signs = !!agent && hasKey(agent.key)
  const on = (k: keyof typeof f) => ({ value: f[k], onChange: (e: any) => setF({ ...f, [k]: e.target.value }) })
  const [fund, perBuy, perDay, maxLoss] = [f.fund, f.perBuy, f.perDay, f.maxLoss].map(num), sale = Number(f.sale), days = Number(f.days)
  const chosen = list.map((a) => coins.data?.find((c) => c.address === a)).filter(Boolean) as Coin[]
  const wrong = !f.name.trim() ? 'Give the pen a name.' : new TextEncoder().encode(f.name.trim()).length > 40 ? 'Use a shorter name.' : !agent ? 'Paste the agent’s card. It starts with ink-agent:' : agent.address.toLowerCase() === account?.toLowerCase() ? 'The agent needs its own key. Do not use your wallet.' : fund === null || !perBuy || !perDay || maxLoss === null ? 'Enter amounts in ETH, such as 0.01.' : perBuy > perDay ? 'One buy cannot be bigger than the limit for the day.' : !(sale >= 0 && sale <= 100) ? 'The sale limit must be between 0 and 100 percent.' : !(days > 0 && days <= 3650) ? 'Choose between 1 and 3650 days.' : !chosen.length ? 'Pick at least one coin.' : lock && last !== code.slice(-8) ? 'Save the recovery code, then type its last 8 characters.' : null
  const open = () => act('open', async () => {
    const ownerKey = lock ? publicKey(await signingKey(secret.master, secret.id)) : NO_KEY
    if (lock) firstLeaf(ownerKey.id)
    const r = await send({ address: config!.hub, abi: hubAbi, functionName: 'openPen', value: fund, args: [{ writer: agent!.address, name: f.name.trim(), limits: { perBuy, perDay, maxLoss, maxSaleLossBps: Math.round(sale * 100), expiry: Math.floor(Date.now() / 1000) + Math.round(days * 86400) }, tokens: chosen.map((c) => c.address), factories: chosen.map((c) => c.factory), writerKey: agent!.key, ownerKey, readerKey: lock ? readerKey(secret.master) : '0x' }] })
    const [log] = parseEventLogs({ abi: hubAbi as any, logs: r.logs, eventName: 'Opened' }) as any[]
    if (lock) keepSecret(log.args.pen, secret.master)
    go(`/pen/${log.args.pen}`)
  })
  return <main className="wrap page">
    <h1>Open a pen</h1>
    <p className="lead">You stay the owner. You can change the limits, stop the agent or take the money back at any time.</p>
    {!config!.hub && <p className="note">The INKgentic contract is not on Ink yet, so a pen cannot be opened here. You can fill in the form to see how it works. If you run this site, <A to="/deploy">put the contract on Ink</A> first.</p>}
    <div className="form">
      <form className="sheet" onSubmit={(e) => { e.preventDefault(); open() }}>
        <fieldset><legend>The agent</legend>
          <label>Pen name<input {...on('name')} maxLength={40} placeholder="Weekend experiment" /></label>
          <label>Agent’s card<input {...on('writer')} spellCheck={false} autoComplete="off" className="mono" placeholder="ink-agent:…" /><small>{signs ? `Address ${agent!.address}. Every trade will also need its quantum-safe signature.` : agent ? 'This is a plain address. It works, but its trades carry only an ordinary wallet signature.' : <>Run <code>node agent/cli.mjs new-key</code> to make one. The keys stay on your computer.</>}</small></label>
        </fieldset>
        <fieldset><legend>The money, in ETH</legend>
          <div className="row"><label>Put in now<input inputMode="decimal" {...on('fund')} /></label><label>Most per buy<input inputMode="decimal" {...on('perBuy')} /></label><label>Most per day<input inputMode="decimal" {...on('perDay')} /></label></div>
        </fieldset>
        <fieldset><legend>When it must stop</legend>
          <div className="row"><label>Stop buying after losing<input inputMode="decimal" {...on('maxLoss')} /><small>ETH, booked by its sales</small></label><label>Never sell below cost by more than<input inputMode="decimal" {...on('sale')} /><small>Percent. You can always sell lower yourself.</small></label><label>Days until it ends<input inputMode="numeric" {...on('days')} /></label></div>
        </fieldset>
        <fieldset><legend>Coins it may buy</legend>
          {coins.error && <p className="bad">{coins.error}</p>}
          <div className="chips">{chosen.map((c) => <button type="button" key={c.address} onClick={() => setList(list.filter((a) => a !== c.address))} aria-label={`Remove ${c.symbol}`}><Pic c={c} />{c.symbol}<span aria-hidden="true">×</span></button>)}</div>
          <label>Add a coin<select value="" disabled={!coins.data || list.length >= 24} onChange={(e) => setList([...list, e.target.value])}><option value="">{coins.data ? 'Choose…' : 'Loading…'}</option>{coins.data?.filter((c) => !list.includes(c.address)).map((c) => <option key={c.address} value={c.address}>{c.symbol}, pool {usd(c.liquidity)}, {c.address.slice(0, 8)}</option>)}</select></label>
        </fieldset>
        <fieldset><legend>Your quantum lock</legend>
          <label className="tick"><input type="checkbox" checked={lock} onChange={(e) => setLock(e.target.checked)} /><span>Ask for a recovery code before money leaves or limits change<small>A second, hash-based signature that the contract checks. Someone with only your wallet key cannot withdraw. It also opens sealed notes from your agent.</small></span></label>
          {lock && <NewCode code={code} last={last} setLast={setLast} />}
        </fieldset>
      </form>
      <aside className="terms" aria-live="polite">
        <h2>In plain words</h2>
        <p>{f.name.trim() || 'This pen'} starts with <b>{f.fund || '0'} ETH</b>. The agent may spend up to <b>{f.perBuy} ETH</b> at a time and <b>{f.perDay} ETH</b> a day, and only on {chosen.length ? <b>{chosen.map((c) => c.symbol).join(', ')}</b> : 'coins you pick'}.</p>
        <p>It stops buying once its sales have lost <b>{f.maxLoss} ETH</b>. It ends on <b>{days > 0 && days <= 3650 ? day(Date.now() / 1000 + days * 86400) : 'the date you choose'}</b>.</p>
        <p>Days run from midnight to midnight UTC, so it could spend two days’ limits around midnight.</p>
        <p>{lock ? 'To take money out you need your wallet and the recovery code. If you lose the code, your wallet can remove the lock after seven days.' : 'Your wallet alone controls the money.'}</p>
        {config!.hub && !config!.demo && <p className="note">This is real money. No outside auditor has read the contract, and nobody can change or repair it. Put in only what you can lose.</p>}
        <button className="btn big" disabled={!!busy || !!wrong || !account || !config!.hub} onClick={open}>{busy ? 'Making the key, then your wallet…' : 'Open this pen'}</button>
        <p className="fine" role="status">{error ? <span className="bad">{error}</span> : wrong ?? (!account ? 'Connect your wallet to open it.' : !config!.hub ? 'The contract is not on Ink yet.' : 'Your wallet shows the exact amount before you sign.')}</p>
      </aside>
    </div>
  </main>
}
