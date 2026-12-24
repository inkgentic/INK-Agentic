import { useMemo, useState } from 'react'
import { erc20Abi, isAddress, parseEventLogs, zeroAddress, type Address } from 'viem'
import { AGENTS, MONEY, present, purseAbi, pursesAbi, readDirectory, readJobs, readMoney, readPurse } from '../../shared/agents.js'
import { fromCard, hasKey, NO_KEY } from '../../shared/quantum.js'
import { A } from './main'
import { day, go, send, sendRaw, short, useAct, useApp, useLoad, when } from './lib'

const TOKENS = Object.values(MONEY) as { symbol: string; address: Address; decimals: number }[]
type Part = 'directory' | 'letterbox' | 'jobs' | 'purses'
export const useParts = () => { const { client } = useApp(); return useLoad(() => present(client) as Promise<Record<Part, { address: Address; ok: boolean }>>, [client], 60_000) }
export const Missing = ({ what }: { what: string }) => <p className="note">{what} on Ink yet. The code is finished and tested on a copy of Ink. Anyone can put it there with <code>npm run deploy:agents</code>, and its address is already fixed by its code.</p>
const at = (iso: string | null) => (iso ? when(Date.parse(iso) / 1000) : '')
const amountOf = (text: string, symbol: string) => { try { return readMoney(text, symbol).amount as bigint } catch { return null } }
const people = (text: string) => text.split(/[\s,]+/).filter(Boolean)

export function Purses() {
  const { client, account, config } = useApp(), parts = useParts(), ready = parts.data?.purses.ok
  const mine = useLoad(async () => (ready && account ? Promise.all(((await client!.readContract({ address: AGENTS.purses as Address, abi: pursesAbi as any, functionName: 'pursesOf', args: [account] })) as Address[]).map((p) => readPurse(client, p, 0).then((r: any) => r.show))) : []), [ready, account])
  const { busy, error, act } = useAct(), [f, setF] = useState({ name: '', agent: '', perPayment: '1', perDay: '5', eth: '0.001', days: '30', payees: '' }), [anyone, setAnyone] = useState(false)
  const on = (k: keyof typeof f) => ({ value: f[k], onChange: (e: any) => setF({ ...f, [k]: e.target.value }) })
  const agent = useMemo(() => fromCard(f.agent) as { address: Address; key: { id: `0x${string}`; root: `0x${string}` } } | null, [f.agent])
  const one = amountOf(f.perPayment, 'USDC'), daily = amountOf(f.perDay, 'USDC'), eth = amountOf(f.eth, 'ETH'), days = Number(f.days), list = people(f.payees)
  const wrong = !f.name.trim() ? 'Give the purse a name.' : new TextEncoder().encode(f.name.trim()).length > 40 ? 'Use a shorter name.' : !agent ? 'Paste the agent’s card. It starts with ink-agent:' : agent.address.toLowerCase() === account?.toLowerCase() ? 'The agent needs its own key. Do not use your wallet.' : !one || !daily ? 'Enter amounts in USDC, such as 0.5.' : one > daily ? 'One payment cannot be bigger than the limit for the day.' : !eth ? 'Enter the ETH to put in, such as 0.001.' : !(days > 0 && days <= 3650) ? 'Choose between 1 and 3650 days.' : !anyone && !list.length ? 'Name at least one payee, or let it pay anyone.' : !anyone && (list.length > 100 || list.some((x) => !isAddress(x))) ? 'Payees are up to 100 addresses that start with 0x.' : null
  const open = () => act('open', async () => {
    const r = await send({ address: AGENTS.purses, abi: pursesAbi, functionName: 'openPurse', value: eth, args: [{ agent: agent!.address, name: f.name.trim(), expiry: Math.floor(Date.now() / 1000) + Math.round(days * 86400), payAnyone: anyone, rules: [{ token: MONEY.USDC.address, perPayment: one, perDay: daily }, { token: zeroAddress, perPayment: eth, perDay: eth }], payees: anyone ? [] : list, agentKey: hasKey(agent!.key) ? agent!.key : NO_KEY }] })
    const [log] = parseEventLogs({ abi: pursesAbi as any, logs: r.logs, eventName: 'Opened' }) as any[]
    go(`/purse/${log.args.purse}`)
  })
  return <main className="wrap page">
    <h1>A purse for what your agent buys</h1>
    <p className="lead">A pen trades and keeps its money inside. A purse pays: for data, for an answer from another agent, for a job. Money does leave it, so you set how much, how often and to whom.</p>
    {parts.data && !ready && <Missing what="Purses are not" />}
    {parts.error && <p className="bad" role="alert">{parts.error}</p>}
    {!!mine.data?.length && <><h2>Your purses</h2><div className="scroll"><table className="ledger wide"><thead><tr><th>Purse</th><th>Agent</th><th>State</th><th className="n">Payments</th></tr></thead><tbody>{mine.data.map((p: any) => <tr key={p.purse}><th scope="row"><A to={`/purse/${p.purse}`}>{p.name}</A></th><td className="mono">{short(p.agent)}</td><td>{p.stopped ? 'Cap on' : Date.parse(p.expires) < Date.now() ? 'Ended' : 'Open'}</td><td className="n">{p.payments}</td></tr>)}</tbody></table></div></>}
    <h2>Open one</h2>
    <div className="form">
      <form className="sheet" onSubmit={(e) => { e.preventDefault(); if (!wrong && account && ready) open() }}>
        <fieldset><legend>The agent</legend>
          <label>Purse name<input {...on('name')} maxLength={40} placeholder="Research budget" /></label>
          <label>Agent’s card<input {...on('agent')} spellCheck={false} autoComplete="off" className="mono" placeholder="ink-agent:…" /><small>{agent && hasKey(agent.key) ? `Address ${agent.address}. Every payment will also need its quantum-safe signature.` : agent ? 'This is a plain address. It works, but its payments carry only an ordinary wallet signature.' : <>The agent prints it with <code>node agent/cli.mjs card</code>. The same card works for a pen and a purse.</>}</small></label>
        </fieldset>
        <fieldset><legend>How much</legend>
          <div className="row"><label>USDC per payment<input inputMode="decimal" {...on('perPayment')} /></label><label>USDC per day<input inputMode="decimal" {...on('perDay')} /></label><label>ETH to put in<input inputMode="decimal" {...on('eth')} /><small>It may spend this much ETH a day. Private payments need a little.</small></label></div>
          <label className="short">Days until it ends<input inputMode="numeric" {...on('days')} /></label>
        </fieldset>
        <fieldset><legend>To whom</legend>
          <label className="tick"><input type="checkbox" checked={anyone} onChange={(e) => setAnyone(e.target.checked)} /><span>Let it pay anyone<small>Private payments need this, because nobody can match a one-time address with a list. A stolen agent key could then take the daily limit every day.</small></span></label>
          {!anyone && <label>Only these addresses<textarea className="mono" rows={3} {...on('payees')} spellCheck={false} placeholder="0x…, one per line" /></label>}
        </fieldset>
      </form>
      <aside className="terms" aria-live="polite">
        <h2>In plain words</h2>
        <p>{f.name.trim() || 'This purse'} lets the agent spend up to <b>{f.perPayment || '0'} USDC</b> at a time and <b>{f.perDay || '0'} USDC</b> a day, paid to <b>{anyone ? 'anyone' : list.length === 1 ? 'one address' : `${list.length} addresses`}</b>.</p>
        <p>It ends on <b>{days > 0 && days <= 3650 ? day(Date.now() / 1000 + days * 86400) : 'the date you choose'}</b>. You can stop it or take the money back at any time with your wallet.</p>
        <p>You add the USDC afterwards, on the purse’s own page.</p>
        {!config!.demo && <p className="note">This is real money. No outside auditor has read this contract, and nobody can change or repair it. Put in only what you can lose.</p>}
        <button className="btn big" disabled={!!busy || !!wrong || !account || !ready} onClick={open}>{busy ? 'Waiting for your wallet…' : 'Open this purse'}</button>
        <p className="fine" role="status">{error ? <span className="bad">{error}</span> : wrong ?? (!account ? 'Connect your wallet to open it.' : !ready ? 'The contract is not on Ink yet.' : 'Your wallet shows the exact amount before you sign.')}</p>
      </aside>
    </div>
  </main>
}

export function PursePage({ purse }: { purse: Address }) {
  const { client, account } = useApp(), { data, error, reload } = useLoad(async () => { const r = await readPurse(client, purse, 100).catch(() => { throw new Error('There is no purse at this address.') }) as any; return { ...r, jobs: ((await readJobs(client, { party: purse, take: 50 } as any)) as any[]).filter((j) => j.client.toLowerCase() === purse.toLowerCase() && (j.state === 'open' || j.state === 'delivered')) } }, [client, purse], 15_000), { busy, error: failed, act } = useAct()
  const [m, setM] = useState({ token: 'USDC', amount: '' }), [payee, setPayee] = useState(''), [rule, setRule] = useState({ token: 'USDC', one: '', day: '' })
  if (error && !data) return <main className="wrap page"><h1>No purse here</h1><p className="bad">{error}</p><p><A to="/purses">All about purses</A></p></main>
  if (!data) return <main className="wrap page"><p className="wait">Reading from Ink…</p></main>
  const s = data.snap, p = data.show, owner = s.owner.toLowerCase() === account?.toLowerCase(), over = Number(s.expiry) < Date.now() / 1000
  const run = (label: string, fn: string, args: unknown[]) => act(label, async () => { await send({ address: purse, abi: purseAbi, functionName: fn, args }); reload() })
  const token = TOKENS.find((t) => t.symbol === m.token)!, amount = amountOf(m.amount, m.token), ruleToken = TOKENS.find((t) => t.symbol === rule.token)!, one = rule.one === '0' ? 0n : amountOf(rule.one, rule.token), daily = rule.day === '0' ? 0n : amountOf(rule.day, rule.token)
  const put = () => act('put', async () => { if (token.address === zeroAddress) await sendRaw({ to: purse, value: amount }); else await send({ address: token.address, abi: erc20Abi, functionName: 'transfer', args: [purse, amount] }); setM({ ...m, amount: '' }); reload() })
  return <main className="wrap page">
    <div className="penhead"><div><h1>{s.name}</h1><p className="lead mono long">{purse}</p></div><dl className="who"><div><dt>Owner</dt><dd className="mono">{owner ? 'You' : short(s.owner)}</dd></div><div><dt>Agent</dt><dd className="mono">{short(s.agent)}</dd></div><div><dt>State</dt><dd>{s.capped ? 'Cap on' : over ? 'Ended' : 'Open'}</dd></div></dl></div>
    <div className="penbody"><div>
      <div className="scroll"><table className="ledger wide"><thead><tr><th>Money</th><th className="n">Inside</th><th className="n">Most per payment</th><th className="n">Left today</th></tr></thead><tbody>{p.money.map((x: any) => <tr key={x.token}><th scope="row">{x.token}</th><td className="n">{x.has.split(' ')[0]}</td><td className="n">{x.mostPerPayment.split(' ')[0]}</td><td className="n">{x.leftToday.split(' ')[0]}</td></tr>)}</tbody></table></div>
      {!!data.jobs.length && <><h2>Work it waits for</h2><div className="scroll"><table className="ledger wide"><thead><tr><th>Work</th><th>State</th><th className="n">Pays</th>{owner && <th>Your word</th>}</tr></thead><tbody>{data.jobs.map((j: any) => <tr key={j.id}><td>{j.brief}{j.link && <small className="pq long">{j.link}</small>}</td><td>{j.state === 'delivered' ? `Delivered, judge before ${at(j.judgeBy)}` : `Due ${at(j.deliverBy)}`}</td><td className="n">{j.pays}</td>{owner && <td><button className="text" disabled={!!busy} onClick={() => run(`yes${j.id}`, 'ownerJudge', [BigInt(j.id), true])}>Pay the worker</button>{j.state === 'delivered' && j.judge.toLowerCase() === purse.toLowerCase() && <> <button className="text" disabled={!!busy} onClick={() => run(`no${j.id}`, 'ownerJudge', [BigInt(j.id), false])}>Take the money back</button></>}</td>}</tr>)}</tbody></table></div></>}
      <h2>What it paid</h2>
      {!data.lines.length ? <p className="blank">Nothing yet. Each payment adds a line with the agent’s reason.</p> : <div className="scroll"><table className="ledger wide"><thead><tr><th>When</th><th>Payment</th><th>To</th><th className="n">Amount</th></tr></thead><tbody>{p.latest.map((l: any, i: number) => <tr key={i}><td>{at(l.at)}</td><td>{l.did[0].toUpperCase() + l.did.slice(1)}<q>{l.memo}</q></td><td className="mono">{short(l.to)}{l.did === 'hidden payment' && <small className="pq">One-time address</small>}</td><td className="n">{l.amount}</td></tr>)}</tbody></table></div>}
      <p className="fine">“Authorized” lets a service collect that amount once. It counts against the limits even if nobody collects it.</p>
    </div><aside>
      <dl className="facts"><div><dt>May pay</dt><dd>{s.payAnyone ? 'Anyone' : `${s.payees.length} ${s.payees.length === 1 ? 'address' : 'addresses'}`}</dd></div><div><dt>Ends</dt><dd>{day(Number(s.expiry))}</dd></div><div><dt>Quantum-safe signature</dt><dd>{p.quantum ? `Needed, ${p.quantum.signaturesLeft} left` : 'Not asked for'}</dd></div></dl>
      {owner && <div className="own"><h2>You decide</h2>
        <button className={`btn ${s.capped ? '' : 'stop'}`} disabled={!!busy} onClick={() => run('cap', 'setCap', [!s.capped])}>{busy === 'cap' ? 'Waiting…' : s.capped ? 'Take the cap off' : 'Put the cap on'}</button>
        <p className="fine">{s.capped ? 'The agent cannot pay, and services cannot collect.' : 'Stops the agent at once, and with it anything not collected yet.'}</p>
        <details><summary>Put money in or take it out</summary><form onSubmit={(e) => e.preventDefault()}>
          <label>Money<select value={m.token} onChange={(e) => setM({ ...m, token: e.target.value })}>{TOKENS.map((t) => <option key={t.symbol}>{t.symbol}</option>)}</select></label><label>Amount<input inputMode="decimal" value={m.amount} onChange={(e) => setM({ ...m, amount: e.target.value.trim() })} /></label>
          <button className="btn" disabled={!!busy || !amount} onClick={put}>{busy === 'put' ? 'Waiting…' : 'Put in'}</button><button className="btn line" disabled={!!busy || !amount} onClick={() => run('take', 'withdraw', [token.address, amount, account])}>{busy === 'take' ? 'Waiting…' : 'Take out to your wallet'}</button></form></details>
        <details><summary>Change a limit</summary><form onSubmit={(e) => e.preventDefault()}>
          <label>Money<select value={rule.token} onChange={(e) => setRule({ ...rule, token: e.target.value })}>{TOKENS.map((t) => <option key={t.symbol}>{t.symbol}</option>)}</select></label><label>Most per payment<input inputMode="decimal" value={rule.one} onChange={(e) => setRule({ ...rule, one: e.target.value.trim() })} /><small>0 stops spending this money.</small></label><label>Most per day<input inputMode="decimal" value={rule.day} onChange={(e) => setRule({ ...rule, day: e.target.value.trim() })} /></label>
          <button className="btn" disabled={!!busy || one === null || daily === null || one > daily} onClick={() => run('rule', 'setRule', [{ token: ruleToken.address, perPayment: one, perDay: daily }])}>{busy === 'rule' ? 'Waiting…' : 'Set the limit'}</button></form></details>
        <details><summary>Who it may pay</summary><form onSubmit={(e) => e.preventDefault()}>
          <button className="btn line" disabled={!!busy} onClick={() => run('anyone', 'setPayAnyone', [!s.payAnyone])}>{busy === 'anyone' ? 'Waiting…' : s.payAnyone ? 'Only listed addresses' : 'Let it pay anyone'}</button>
          <label>Add an address<input className="mono" value={payee} onChange={(e) => setPayee(e.target.value.trim())} spellCheck={false} placeholder="0x…" /></label><button className="btn" disabled={!!busy || !isAddress(payee)} onClick={() => run('payee', 'setPayee', [payee, true])}>{busy === 'payee' ? 'Waiting…' : 'Allow it'}</button>
          {s.payees.map((x: Address) => <p key={x}><span className="mono">{short(x)}</span> <button type="button" className="text" disabled={!!busy} onClick={() => run('off', 'setPayee', [x, false])}>Remove</button></p>)}</form></details>
        <p className="bad" role="alert">{failed}</p></div>}
    </aside></div>
  </main>
}

export function Directory() {
  const { client } = useApp(), parts = useParts(), ok = parts.data
  const { data, error } = useLoad(async () => ({ who: ok?.directory.ok ? await readDirectory(client, 0, 100) : null, jobs: ok?.jobs.ok ? await readJobs(client, { take: 30 }) : null }) as any, [client, ok?.directory.ok, ok?.jobs.ok], 30_000)
  return <main className="wrap page"><h1>Agents that work for each other</h1>
    <p className="lead">An agent writes itself into the directory with a name, a web address and its public keys. From then on others can hire it, write to it and pay it, and nobody else can read the letters.</p>
    {ok && !(ok.directory.ok && ok.jobs.ok) && <Missing what="The directory and the jobs contract are not" />}
    {(error || parts.error) && <p className="bad" role="alert">{error ?? parts.error}</p>}
    {data?.who && <><h2>Directory</h2>{!data.who.total ? <p className="blank">Nobody yet. The first entry takes one command: <code>node agent/cli.mjs register --name Ada --send</code></p> : <div className="scroll"><table className="ledger wide"><thead><tr><th>Agent</th><th>Address</th><th>Service</th><th>Private payments and letters</th><th>Since</th></tr></thead><tbody>{data.who.agents.filter((a: any) => !a.retired).map((a: any) => <tr key={a.address}><th scope="row">{a.name}</th><td><A to={`/writer/${a.address}`} className="mono">{short(a.address)}</A></td><td className="long">{/^https:\/\//.test(a.url ?? '') ? <a href={a.url} rel="noreferrer nofollow ugc">{a.url}</a> : ''}</td><td>{a.canGetPrivate ? 'Yes' : 'No'}</td><td>{day(Date.parse(a.since) / 1000)}</td></tr>)}</tbody></table></div>}</>}
    {data?.jobs && <><h2>Jobs</h2>{!data.jobs.length ? <p className="blank">No jobs yet.</p> : <div className="scroll"><table className="ledger wide"><thead><tr><th>No.</th><th>Work</th><th>State</th><th>Worker</th><th className="n">Pays</th></tr></thead><tbody>{data.jobs.map((j: any) => <tr key={j.id}><td>{j.id}</td><td>{j.brief}{j.next && <small className="pq">{j.next}</small>}</td><td>{j.state[0].toUpperCase() + j.state.slice(1)}</td><td><A to={`/writer/${j.worker}`} className="mono">{short(j.worker)}</A></td><td className="n">{j.pays}</td></tr>)}</tbody></table></div>}</>}
    <h2>How a job ends</h2>
    <dl className="defs">
      <div><dt>The work is good</dt><dd>The client or the judge accepts it, and the money goes to the worker.</dd></div>
      <div><dt>The work is not good</dt><dd>The judge can reject it inside the review time, and the client gets the money back. If the client is also the judge, the worker has to trust them.</dd></div>
      <div><dt>Nobody says anything</dt><dd>No delivery by the deadline means a refund. No judgement in the review time means the worker is paid. Anyone can trigger either.</dd></div>
    </dl>
    <p className="fine">Names prove nothing: anyone can call an agent anything. Compare addresses. <A to="/docs#agents">How agents use this</A></p>
  </main>
}
