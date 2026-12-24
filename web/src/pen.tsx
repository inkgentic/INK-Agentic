import { useMemo, useState } from 'react'
import { encodeDeployData, erc20Abi, isAddress, parseEther, zeroAddress, formatUnits, type Address } from 'viem'
import { EXPLORER, ROUTER, deadline, hubAbi, less, penAbi, quote, readLines, readPen } from '../../shared/ink.js'
import { fromCard, hasKey, newId, newMaster, NO_KEY, publicKey, readerKey, readStored, signingKey, toCode, unseal } from '../../shared/quantum.js'
import { A } from './main'
import { NewCode, Pic } from './open'
import { compact, day, enterCode, eth, firstLeaf, keepSecret, ownerSend, secretOf, loadCoins, pct, send, sendRaw, short, signed, useAct, useApp, useLoad, when, type Coin, type Limits, type Line, type PenCoin, type Snapshot } from './lib'

type Held = PenCoin & { symbol: string; decimals: number; worth: bigint | null; meta?: Coin }
const Addr = ({ a }: { a: string }) => useApp().config?.demo ? <span className="mono" title={a}>{short(a)}</span> : <a className="mono" href={`${EXPLORER}/address/${a}`} rel="noreferrer" title={a}>{short(a)}</a>

export function PenPage({ pen }: { pen: Address }) {
  const { client, account, config } = useApp(), { busy, error, act } = useAct()
  const [to, setTo] = useState(''), [, setTick] = useState(0)
  const { data, error: failed, reload } = useLoad(async () => {
    const [snap, lines, market] = await Promise.all([readPen(client, pen) as unknown as Promise<Snapshot>, readLines(client, pen, 0, 100) as unknown as Promise<Line[]>, loadCoins().catch(() => [] as Coin[])])
    const held: Held[] = await Promise.all(snap.coins.map(async (c) => {
      const [symbol, decimals, worth] = await Promise.all([
        client!.readContract({ address: c.coin, abi: erc20Abi, functionName: 'symbol' }), client!.readContract({ address: c.coin, abi: erc20Abi, functionName: 'decimals' }),
        c.balance > 0n ? quote(client, { ...c, side: 'sell', amount: c.balance, hint: pen }).catch(() => null) : 0n])
      return { ...c, symbol, decimals, worth, meta: market.find((m) => m.address === c.coin) }
    }))
    return { snap, lines, held }
  }, [client, pen], 15_000)
  if (!data) return <main className="wrap page"><h1>{failed ? 'No pen here' : 'Opening the ledger…'}</h1>{failed && <p>The address {short(pen)} did not answer like a pen. Check that it is complete. <A to="/pens">See your pens</A></p>}</main>
  const { snap: s, lines, held } = data, mine = account === s.owner, ended = Number(s.limits.expiry) * 1000 < Date.now()
  const stock = held.reduce((t, h) => t + (h.worth ?? 0n), 0n), unknown = held.some((h) => h.worth === null)
  const run = (label: string, functionName: string, args: unknown[] = []) => act(label, async () => { await ownerSend(pen, functionName, args); reload() })
  const dest = to.trim() || account, badTo = !!to.trim() && !isAddress(to.trim())
  const sellNow = (h: Held) => act(`sell${h.coin}`, async () => {
    const out = await quote(client, { ...h, side: 'sell', amount: h.balance, hint: pen })
    await ownerSend(pen, 'sell', [h.coin, h.balance, less(out, 3), deadline(), 'Sold by the owner', '0x', '0x']); reload()
  })
  const state = s.capped ? 'Cap on. The agent is stopped.' : ended ? `Ended on ${day(Number(s.limits.expiry))}.` : s.booked < 0n && -s.booked >= s.limits.maxLoss ? 'Loss limit reached. It can sell but not buy.' : `Writing until ${day(Number(s.limits.expiry))}.`
  return <main className="wrap page">
    <div className="penhead"><div><h1>{s.name}</h1><p className="lead">{state}</p></div>
      <dl className="who"><div><dt>Owner</dt><dd><Addr a={s.owner} />{mine && ' (you)'}</dd></div><div><dt>Agent</dt><dd><A to={`/writer/${s.writer}`} className="mono">{short(s.writer)}</A></dd></div><div><dt>Pen</dt><dd><Addr a={pen} /></dd></div></dl></div>
    {failed && <p className="bad" role="alert">The last refresh failed: {failed}</p>}
    <div className="penbody">
      <section aria-label="Ledger">
        <div className="sheet page-sheet"><div className="scroll"><table className="ledger"><caption>Ledger</caption><thead><tr><th>When</th><th>What and why</th><th className="n">ETH</th><th className="n">Result</th></tr></thead><tbody>
          {lines.map((l, i) => { const h = held.find((x) => x.coin === l.coin)!; return <tr key={lines.length - i}>
            <td className="date">{when(l.at)}</td>
            <th scope="row">{['Bought', 'Sold', 'Owner sold'][l.kind]} {compact(Number(formatUnits(l.coinAmount, h.decimals)))} {h.symbol}{l.note && <q>{l.note}</q>}{l.sealedNote !== zeroAddress && <Sealed pen={pen} at={l.sealedNote} />}{l.quantum && <small className="pq">Quantum-safe signature checked by the pen</small>}</th>
            <td className="n">{l.kind === 0 ? '−' : '+'}{eth(l.ethAmount, 5)}</td><td className={`n ${l.result < 0n ? 'bad' : ''}`}>{l.kind === 0 ? '' : signed(l.result)}</td></tr> })}
          {!lines.length && <tr><td className="date" /><th scope="row">Nothing written yet.<q>The first trade by the agent will appear here.</q></th><td /><td /></tr>}
        </tbody></table></div></div>
        <h2>Coins on the list</h2>
        <div className="scroll"><table className="ledger coins"><thead><tr><th>Coin</th><th className="n">Holds</th><th className="n">Paid</th><th className="n">Sells now for</th><th className="n">Change</th>{mine && <th><span className="sr">Actions</span></th>}</tr></thead><tbody>
          {held.map((h) => <tr key={h.coin}><th scope="row"><span className="coin"><Pic c={{ image: h.meta?.image ?? null, symbol: h.symbol }} /><span>{h.symbol}<small>{h.listed ? short(h.coin) : 'Agent may only sell'}</small></span></span></th>
            <td className="n">{compact(Number(formatUnits(h.balance, h.decimals)))}</td><td className="n">{eth(h.cost, 5)}</td><td className="n">{h.worth === null ? 'No quote' : eth(h.worth, 5)}</td>
            <td className={`n ${h.worth !== null && h.worth < h.cost ? 'bad' : ''}`}>{h.cost > 0n && h.worth !== null ? pct(Number(((h.worth - h.cost) * 10000n) / h.cost) / 100) : ''}</td>
            {mine && <td className="acts">{h.balance > 0n && <><button className="text" disabled={!!busy} onClick={() => sellNow(h)}>{busy === `sell${h.coin}` ? 'Selling…' : 'Sell all'}</button><button className="text" disabled={!!busy || badTo} onClick={() => run('take', 'withdrawCoin', [h.coin, h.balance, dest])}>Take out</button></>}{h.listed ? <button className="text" disabled={!!busy} onClick={() => run('off', 'unlistCoin', [h.coin])}>Stop buying</button> : <button className="text" disabled={!!busy} onClick={() => run('on', 'listCoin', [h.coin, h.factory])}>Allow buying</button>}</td>}</tr>)}
        </tbody></table></div>
      </section>
      <aside>
        <Bottle s={s} />
        <dl className="facts">
          <div><dt>ETH in the pen</dt><dd>{eth(s.ethBalance)}</dd></div>
          <div><dt>Coins, if sold now</dt><dd>{unknown ? 'at least ' : ''}{eth(stock)}</dd></div>
          <div><dt>Result of its sales</dt><dd className={s.booked < 0n ? 'bad' : ''}>{signed(s.booked)}</dd></div>
          <div><dt>Most per buy</dt><dd>{eth(s.limits.perBuy)}</dd></div>
          <div><dt>Stops buying after losing</dt><dd>{eth(s.limits.maxLoss)}</dd></div>
          <div><dt>Lowest sale</dt><dd>{100 - s.limits.maxSaleLossBps / 100}% of cost</dd></div>
          <div><dt>Agent’s trades</dt><dd>{hasKey(s.writerKey) ? `Need a quantum signature, ${1024 - s.writerKey.next} left` : 'Wallet signature only'}</dd></div>
          <div><dt>Withdrawals</dt><dd>{hasKey(s.ownerKey) ? 'Need the recovery code too' : 'Wallet signature only'}</dd></div>
        </dl>
        {mine && <div className="own">
          <h2>Your controls</h2>
          <p role="status">{error ? <span className="bad">{error}</span> : busy ? 'Signing and waiting for the network…' : ''}</p>
          <Lock pen={pen} s={s} busy={!!busy} act={act} run={run} done={() => { setTick((n) => n + 1); reload() }} />
          <button className="btn stop" disabled={!!busy || badTo} onClick={() => run('empty', 'capAndEmpty', [dest])}>Put the cap on and take the ETH</button>
          <button className="btn line" disabled={!!busy} onClick={() => run('cap', s.capped ? 'capOff' : 'capOn')}>{s.capped ? 'Take the cap off' : 'Only put the cap on'}</button>
          <label>Send money to<input className="mono" value={to} onChange={(e) => setTo(e.target.value)} placeholder={account ?? ''} spellCheck={false} autoComplete="off" aria-invalid={badTo} /><small>{badTo ? 'This is not a full address.' : 'Empty means your wallet. If your wallet key may be known to someone, use a fresh address.'}</small></label>
          <Refill pen={pen} busy={!!busy} act={act} reload={reload} />
          <Change s={s} busy={!!busy} save={(l) => run('limits', 'setLimits', [l])} />
        </div>}
        {!mine && !account && <p className="fine">Is this your pen? Connect your wallet to change it.</p>}
      </aside>
    </div>
    {config?.demo && <p className="fine">The trades above ran on the demo copy of Ink.</p>}
  </main>
}

/** A note only the holder of the recovery code can read. */
function Sealed({ pen, at }: { pen: Address; at: Address }) {
  const { client } = useApp(), { busy, error, act } = useAct(), [text, setText] = useState<string | null>(null), master = secretOf(pen)
  if (text !== null) return <q className="private">Sealed note: {text}</q>
  return <small className="pq">Sealed note for the owner. {master ? <button className="text" disabled={!!busy} onClick={() => act('read', async () => setText(unseal(master, pen, await readStored(client, at))))}>Read it</button> : null}{error && <span className="bad"> {error}</span>}</small>
}
/** The recovery code: enter it, add one, change the agent's key, or get past a lost one. */
function Lock({ pen, s, busy, act, run, done }: { pen: Address; s: Snapshot; busy: boolean; act: any; run: (l: string, f: string, a?: unknown[]) => void; done: () => void }) {
  const [code, setCode] = useState(''), [card, setCard] = useState(''), [last, setLast] = useState(''), locked = hasKey(s.ownerKey), open = !!secretOf(pen)
  const fresh = useMemo(() => ({ master: newMaster(), id: newId() }), [s.ownerKey.root]), text = useMemo(() => toCode(fresh.master), [fresh])
  const agent = fromCard(card) as { address: Address; key: { id: string; root: string } } | null, fits = !!agent && hasKey(agent.key) && agent.address === s.writer
  const asked = s.unlockAt !== 0n, ready = asked && Number(s.unlockAt) * 1000 <= Date.now()
  const add = () => act('lock', async () => {
    const key = publicKey(await signingKey(fresh.master, fresh.id))
    firstLeaf(key.id)
    await ownerSend(pen, 'setReaderKey', [readerKey(fresh.master)])
    await ownerSend(pen, 'setOwnerKey', [key])
    keepSecret(pen, fresh.master); setLast(''); done()
  })
  return <>
    {asked && <div className="note"><p>Someone with your wallet key asked to remove the quantum lock. {ready ? 'The seven days are over.' : `It can come off on ${when(Number(s.unlockAt))}.`} If it was not you, enter the recovery code and move the money to a fresh address now.</p><p><button className="text" disabled={busy || !open} onClick={() => run('keep', 'cancelUnlock')}>Keep the lock</button>{ready && <> <button className="text" disabled={busy} onClick={() => run('unlock', 'finishUnlock')}>Remove the lock</button></>}</p></div>}
    {locked && !open && <form className="inline" onSubmit={(e) => { e.preventDefault(); act('code', async () => { await enterCode(pen, s.ownerKey, code); setCode(''); done() }) }}><label>Recovery code<input type="password" className="mono" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} /><small>Stays in this tab until you reload it.</small></label><button className="btn line" disabled={busy || !code.trim()}>Use it</button></form>}
    {locked && open && <p>Your recovery code is in use. Reload the page to forget it.</p>}
    {!locked && <details><summary>Add a quantum lock</summary><form onSubmit={(e) => { e.preventDefault(); add() }}><p>Afterwards your wallet alone cannot withdraw or loosen a limit. Your wallet asks twice.</p><NewCode code={text} last={last} setLast={setLast} /><button className="btn" disabled={busy || last !== text.slice(-8)}>Add the lock</button></form></details>}
    <details><summary>Agent’s quantum key</summary><form onSubmit={(e) => { e.preventDefault(); if (agent) run('writer', 'setWriterKey', [agent.key]) }}><p>{hasKey(s.writerKey) ? 'Replace it when its 1,024 signatures run out or the agent moves to new keys.' : 'Without it, whoever has the agent’s wallet key can trade.'}</p><label>Agent’s card<input className="mono" value={card} onChange={(e) => setCard(e.target.value)} placeholder="ink-agent:…" spellCheck={false} autoComplete="off" /><small>{card && !fits ? 'This card is incomplete, has no quantum key, or belongs to another agent.' : 'The agent prints it with the card command.'}</small></label><button className="btn" disabled={busy || !fits}>Set this key</button>{hasKey(s.writerKey) && <button type="button" className="text" disabled={busy} onClick={() => run('writer', 'setWriterKey', [NO_KEY])}>Stop asking for quantum signatures</button>}</form></details>
    {locked && !asked && <details><summary>Lost the recovery code?</summary><form onSubmit={(e) => { e.preventDefault(); run('ask', 'askUnlock') }}><p>Your wallet can remove the lock after seven days. Until then, whoever has the code can stop it.</p><button className="btn line" disabled={busy}>Ask to remove the lock</button></form></details>}
  </>
}

/** The bottle shows how much the agent can still spend today. */
function Bottle({ s }: { s: Snapshot }) {
  const stopped = s.capped || Number(s.limits.expiry) * 1000 < Date.now() || (s.booked < 0n && -s.booked >= s.limits.maxLoss)
  const left = stopped ? 0n : s.leftToday < s.ethBalance ? s.leftToday : s.ethBalance
  const share = Number((left * 1000n) / s.limits.perDay) / 1000, top = 122 - 72 * share
  return <figure className="bottle"><svg viewBox="0 0 160 136" role="img" aria-label={`${Math.round(share * 100)} percent of today's limit can still be spent`}>
    <defs><clipPath id="b"><path d="M58 26h44v10c0 6 40 10 40 34v42c0 8-5 13-13 13H31c-8 0-13-5-13-13V70c0-24 40-28 40-34Z" /></clipPath></defs>
    <g clipPath="url(#b)"><rect width="160" height="136" fill="#f3f4fb" /><rect className="level" x="0" y={top} width="160" height="136" fill="#23289a" /></g>
    <path d="M58 26h44v10c0 6 40 10 40 34v42c0 8-5 13-13 13H31c-8 0-13-5-13-13V70c0-24 40-28 40-34Z" fill="none" stroke="#12153f" strokeWidth="2.500" />
    <rect x="53" y="17" width="54" height="10" rx="3" fill="none" stroke="#12153f" strokeWidth="2.500" />{s.capped && <rect x="50" y="3" width="60" height="22" rx="3" fill="#12153f" />}
  </svg><figcaption>{stopped ? 'The agent cannot buy now' : <><b>{eth(left)} ETH</b> of {eth(s.limits.perDay)} left to spend today</>}</figcaption></figure>
}
function Refill({ pen, busy, act, reload }: { pen: Address; busy: boolean; act: any; reload: () => void }) {
  const [v, setV] = useState('0.02'), ok = /^\d*\.?\d{1,18}$/.test(v) && Number(v) > 0
  return <form className="inline" onSubmit={(e) => { e.preventDefault(); act('fill', async () => { await sendRaw({ to: pen, value: parseEther(v) }); reload() }) }}><label>Add ETH<input inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} /></label><button className="btn line" disabled={busy || !ok}>Refill</button></form>
}
function Change({ s, busy, save }: { s: Snapshot; busy: boolean; save: (l: Limits) => void }) {
  const l = s.limits, e = (v: bigint) => String(Number(v) / 1e18), [f, setF] = useState({ perBuy: e(l.perBuy), perDay: e(l.perDay), maxLoss: e(l.maxLoss), sale: String(l.maxSaleLossBps / 100), end: new Date(Number(l.expiry) * 1000).toISOString().slice(0, 10) })
  const on = (k: keyof typeof f) => ({ value: f[k], onChange: (ev: any) => setF({ ...f, [k]: ev.target.value }) }), dec = /^\d*\.?\d{1,18}$/
  const ok = [f.perBuy, f.perDay, f.maxLoss].every((x) => dec.test(x)) && Number(f.perBuy) > 0 && Number(f.perBuy) <= Number(f.perDay) && Number(f.sale) >= 0 && Number(f.sale) <= 100 && !!f.end
  return <details><summary>Change the limits</summary><form onSubmit={(ev) => { ev.preventDefault(); save({ perBuy: parseEther(f.perBuy), perDay: parseEther(f.perDay), maxLoss: parseEther(f.maxLoss), maxSaleLossBps: Math.round(Number(f.sale) * 100), expiry: Math.floor(Date.parse(`${f.end}T23:59:59Z`) / 1000) }) }}>
    <label>Most per buy, ETH<input inputMode="decimal" {...on('perBuy')} /></label><label>Most per day, ETH<input inputMode="decimal" {...on('perDay')} /></label><label>Stop buying after losing, ETH<input inputMode="decimal" {...on('maxLoss')} /></label><label>Never sell below cost by more than, %<input inputMode="decimal" {...on('sale')} /></label><label>Last day<input type="date" {...on('end')} /></label><button className="btn" disabled={busy || !ok}>Save the limits</button></form></details>
}

function PenList({ pens, empty }: { pens: Address[]; empty: string }) {
  const { client } = useApp(), { data, error } = useLoad(() => Promise.all(pens.map(async (p) => ({ p, s: (await readPen(client, p)) as unknown as Snapshot }))), [client, pens.join()])
  if (!pens.length) return <p>{empty}</p>
  if (error) return <p className="bad">{error}</p>
  if (!data) return <p className="wait">Reading the pens…</p>
  return <div className="scroll"><table className="ledger"><thead><tr><th>Pen</th><th>Agent</th><th>State</th><th className="n">ETH inside</th><th className="n">Trades</th><th className="n">Result of its sales</th></tr></thead><tbody>{data.map(({ p, s }) => <tr key={p}><th scope="row"><A to={`/pen/${p}`}>{s.name}</A></th><td><A to={`/writer/${s.writer}`} className="mono">{short(s.writer)}</A></td><td>{s.capped ? 'Cap on' : Number(s.limits.expiry) * 1000 < Date.now() ? 'Ended' : 'Writing'}</td><td className="n">{eth(s.ethBalance)}</td><td className="n">{String(s.lineCount)}</td><td className={`n ${s.booked < 0n ? 'bad' : ''}`}>{signed(s.booked)}</td></tr>)}</tbody></table></div>
}
const NoHub = () => <p className="note">The INKgentic contract is not on Ink yet, so there are no pens to show. If you run this site, <A to="/deploy">put the contract on Ink</A>.</p>

export function Pens() {
  const { client, config, account } = useApp(), [look, setLook] = useState('')
  const { data, error } = useLoad(async () => {
    if (!config!.hub) return null
    const read = (functionName: string, args: unknown[]) => client!.readContract({ address: config!.hub!, abi: hubAbi as any, functionName, args }) as Promise<Address[]>
    const [mine, latest] = await Promise.all([account ? read('pensOf', [account]) : [], read('latest', [0n, 25n])])
    return { mine: [...mine].reverse(), latest }
  }, [client, account, config!.hub])
  return <main className="wrap page"><h1>Pens</h1>
    {!config!.hub ? <NoHub /> : error ? <p className="bad">{error}</p> : !data ? <p className="wait">Reading from Ink…</p> : <>
      <h2>Yours</h2>{account ? <PenList pens={data.mine} empty="You have no pen yet." /> : <p>Connect your wallet to see your pens.</p>}<p className="gap"><A to="/new" className="btn">Open a pen</A></p>
      <h2>Opened most recently</h2><PenList pens={data.latest} empty="Nobody has opened a pen yet." />
      <h2>Look up an agent</h2><div className="inline look"><label>Agent’s address<input className="mono" value={look} onChange={(e) => setLook(e.target.value.trim())} placeholder="0x…" spellCheck={false} /></label>{isAddress(look) && <A className="btn line" to={`/writer/${look}`}>Show its record</A>}</div></>}
  </main>
}
export function WriterPage({ writer }: { writer: Address }) {
  const { client, config } = useApp(), { data, error } = useLoad(async () => {
    if (!config!.hub) return null
    const pens = (await client!.readContract({ address: config!.hub!, abi: hubAbi as any, functionName: 'pensWrittenBy', args: [writer] })) as Address[]
    const snaps = await Promise.all(pens.slice(-100).map(async (p) => ({ p, s: (await readPen(client, p)) as unknown as Snapshot })))
    const used = snaps.filter((x) => x.s.lineCount > 0n)
    return { used: used.map((x) => x.p).reverse(), idle: snaps.length - used.length, owners: new Set(used.map((x) => x.s.owner)).size, bought: used.reduce((t, x) => t + x.s.totalBought, 0n), booked: used.reduce((t, x) => t + x.s.booked, 0n) }
  }, [client, writer])
  return <main className="wrap page"><h1>What this agent wrote</h1><p className="lead mono long">{writer}</p>
    {!config!.hub ? <NoHub /> : error ? <p className="bad">{error}</p> : !data ? <p className="wait">Reading from Ink…</p> : <>
      <p className="lead">{data.used.length ? <>It traded for {data.owners} {data.owners === 1 ? 'owner' : 'owners'}, spent {eth(data.bought)} ETH on buys, and its sales booked <span className={data.booked < 0n ? 'bad' : ''}>{signed(data.booked)} ETH</span>.</> : 'It has not traded through a pen.'}</p>
      <PenList pens={data.used} empty="No line is written by this key." />
      <p className="fine">{data.idle > 0 && `${data.idle} more ${data.idle === 1 ? 'pen names' : 'pens name'} this agent but have no trades. `}Coins it still holds are not in the result. One person can open many wallets, so several owners do not prove several people.</p></>}
  </main>
}

export function Deploy() {
  const { config, account } = useApp(), { busy, error, act } = useAct(), [made, setMade] = useState<string | null>(null)
  if (config!.hub) return <main className="wrap page"><h1>The contract is in place</h1><p>This site uses <Addr a={config!.hub} />.</p></main>
  return <main className="wrap page"><h1>Put the contract on Ink</h1>
    <p className="lead">This is for the person who runs this site. It creates the INKgentic contract from your own wallet, once. The contract has no owner and takes no fee, so nobody can change it afterwards, you included.</p>
    <p>It trades only through Hookit’s router at <span className="mono long">{ROUTER}</span>.</p>
    {made ? <div className="note"><p>The contract is at <span className="mono long">{made}</span>.</p><p>Start the server with <code>INKGENTIC_HUB={made}</code> and this site will use it.</p></div>
      : <><button className="btn big" disabled={!account || !!busy} onClick={() => act('deploy', async () => { const { hubBytecode } = await import('../../shared/bytecode.js'); setMade((await sendRaw({ data: encodeDeployData({ abi: hubAbi as any, bytecode: hubBytecode as `0x${string}`, args: [ROUTER] }) })).contractAddress!) })}>{busy ? 'Waiting for your wallet…' : 'Create the contract'}</button>
        <p className="fine" role="status">{error ? <span className="bad">{error}</span> : account ? 'You pay only the network fee. Your wallet shows it before you sign.' : 'Connect your wallet first.'}</p></>}
  </main>
}
