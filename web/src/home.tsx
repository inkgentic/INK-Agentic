import { useEffect, useState } from 'react'
import { formatEther, parseEther } from 'viem'
import { roundTrip, plainError } from '../../shared/ink.js'
import { A, Token } from './main'
import { Missing, useParts } from './office'
import { compact, loadCoins, useApp, useLoad } from './lib'

function Rehearsal() {
  const { client, config } = useApp(), coins = useLoad(loadCoins, [])
  const [at, setAt] = useState(0), [amount, setAmount] = useState('0.01'), [r, setR] = useState<{ kept?: number; coins?: bigint; back?: bigint; error?: string } | null>(null)
  const coin = coins.data?.[at], ok = /^\d*\.?\d+$/.test(amount) && Number(amount) > 0 && Number(amount) <= 10
  useEffect(() => {
    if (!client || !coin || !ok) return
    let on = true; setR(null)
    const t = setTimeout(() => roundTrip(client, { ...coin, coin: coin.address }, parseEther(amount)).then((x: any) => on && setR({ kept: x.kept, coins: x.coins, back: x.ethBack }), (e: unknown) => on && setR({ error: plainError(e) })), 350)
    return () => { on = false; clearTimeout(t) }
  }, [client, coin?.address, amount])
  return <div className="sheet rehearse">
    <div className="ask">
      <label>Coin<select value={at} onChange={(e) => setAt(+e.target.value)} disabled={!coins.data}>{coins.data?.slice(0, 40).map((c, i) => <option key={c.address} value={i}>{c.symbol} ({c.name})</option>) ?? <option>Loading…</option>}</select></label>
      <label>ETH to spend<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.trim())} aria-invalid={!ok} /></label>
    </div>
    <div aria-live="polite">
      {coins.error ? <p className="bad">{coins.error}</p> : !ok ? <p>Enter an amount above 0 and up to 10 ETH.</p> : r?.error ? <p className="bad">{r.error} An agent should not trade this coin now.</p> : !r ? <p className="wait">Asking the router on Ink…</p> : <dl className="answer">
        <div><dt>Buys</dt><dd>{compact(Number(formatEther(r.coins!)))} {coin!.symbol}</dd></div>
        <div><dt>Sold straight back, pays</dt><dd>{Number(formatEther(r.back!)).toFixed(6)} ETH</dd></div>
        <div className="sum"><dt>Cost of the round trip</dt><dd>{((1 - r.kept!) * 100).toFixed(2)}%</dd></div>
      </dl>}
    </div>
    <p className="fine">{config?.demo ? 'Read from the demo copy of Ink.' : 'Read from Ink as you type.'} This is a question to the router, not a trade.</p>
  </div>
}

const CAN: [string, string][] = [
  ['Buy a coin on your list', 'Up to your limit per buy and per day'],
  ['Sell what the pen holds', 'The ETH goes back into the pen'],
  ['Write one reason per trade', 'Up to 160 characters, public for good'],
]
const CANNOT: [string, string][] = [
  ['Send ETH or coins to anyone', 'There is no such function for the agent'],
  ['Buy a coin you did not list', 'Refused: CoinNotListed'],
  ['Go over the limit for the day', 'Refused: OverPerDay'],
  ['Keep buying after your loss limit', 'Refused: LossLimitReached'],
  ['Dump a coin far below its cost', 'Refused: SaleTooFarBelowCost'],
  ['Do anything once you put the cap on', 'Refused: Capped'],
]

export function Home() {
  const parts = useParts()
  return <main>
    <section className="hero">
      <picture><source media="(max-width: 760px)" srcSet="/desk-m.webp" /><img src="/desk-2400.webp" srcSet="/desk-1200.webp 1200w, /desk-2400.webp 2400w" sizes="100vw" alt="An open bottle of blue ink beside a ledger page, with a fountain pen resting on the last written line" fetchPriority="high" /></picture>
      <div className="wrap"><div className="say">
        <h1>Give your agent a pen. <em>Keep the bottle.</em></h1>
        <p>Open a small wallet on Ink for your AI agent. It can trade the coins you list, inside limits a contract enforces. It has no way to withdraw.</p>
        <p className="act"><A to="/new" className="btn big">Open a pen</A><A to="/try" className="btn line big">Try a plan first</A></p>
      </div></div>
    </section>
    <Token />

    <section className="wrap split">
      <div><h2>The contract says no, <em>so you don’t have to.</em></h2></div>
      <p className="lead">A limit in a prompt is a request. A limit in a program on your laptop ends where the laptop ends. A pen’s limits live in the contract that holds the money, so a confused or hijacked agent meets the same wall.</p>
      <div className="sheet rules">
        <table><caption>Your agent can</caption><tbody>{CAN.map(([a, b]) => <tr key={a}><th scope="row">{a}</th><td>{b}</td></tr>)}</tbody></table>
        <table className="no"><caption>Your agent cannot</caption><tbody>{CANNOT.map(([a, b]) => <tr key={a}><th scope="row">{a}</th><td>{b}</td></tr>)}</tbody></table>
      </div>
    </section>

    <section className="blotter"><div className="wrap two">
      <div>
        <h2>Know the cost <em>before the ink is wet.</em></h2>
        <p>Every coin on Hookit has its own trading rules, and some take a cut of each trade. Ask the router what a buy pays, and what you would get by selling straight back. Your agent asks the same question before it trades.</p>
        <p><A to="/coins">See all coins a pen can trade</A></p>
      </div>
      <Rehearsal />
    </div></section>

    <section className="wrap split pencil">
      <h2>First in pencil. <em>Then in ink.</em></h2>
      <p className="lead">You do not have to trust an agent, or this site, with money to see how it trades. The same plan runs in every step.</p>
      <dl className="defs">
        <div><dt><A to="/try">Test the plan on old prices</A></dt><dd>Repeat buys, a trend, a dip, a price range or fixed shares, with up to 80 days of real Hookit prices, beside what simply holding would have done. Runs here in your browser.</dd></div>
        <div><dt><A to="/docs#practice">Practice on live prices</A></dt><dd>A practice pen asks Hookit’s router for every price and keeps the books in a file on your computer. The ETH is pretend.</dd></div>
        <div><dt><A to="/docs#desk">Let it ask you</A></dt><dd>The desk is a control page on your own computer. The plan, or Claude following your rules, proposes a trade, and you say yes or no.</dd></div>
        <div><dt><A to="/docs#alarms">Let it trade, and hear about it</A></dt><dd>Alarms tell you in the terminal, on Telegram or by signed webhook when it trades, loses, or when someone touches your pen’s settings.</dd></div>
      </dl>
    </section>

    <section className="night"><div className="wrap two">
      <div>
        <h2>Hand it over <em>in one block of text.</em></h2>
        <p>The agent runs on your computer with its own key. Connect it to an AI app over MCP, call it from a terminal, or let it follow a fixed plan.</p>
        <p>Trades are dry runs until you say otherwise.</p>
        <p><A to="/docs">Set up the agent</A></p>
      </div>
      <pre tabIndex={0}><code>{`{
  "mcpServers": {
    "inkgentic": {
      "command": "node",
      "args": ["/path/to/inkgentic/agent/cli.mjs", "mcp"],
      "env": {
        "INKGENTIC_PEN": "0x… your pen",
        "INKGENTIC_KEY": "0x… the agent’s own key",
        "INKGENTIC_QUANTUM": "… its quantum-safe key"
      }
    }
  }
}`}</code></pre>
    </div></section>

    <section className="wrap split purse">
      <h2>A pen to trade. <em>A purse to pay.</em></h2>
      <p className="lead">Agents buy things too: a data feed, an answer, an hour of another agent’s work. A purse is a second wallet for that, with your limits per payment, per day and per payee.</p>
      <dl className="defs">
        <div><dt><A to="/purses">Pay for an answer</A></dt><dd>When a web address asks for money with x402, the purse’s contract allows that service to collect that amount once, in USDC on Ink.</dd></div>
        <div><dt><A to="/docs#agents">Look before you pay</A></dt><dd>Ink shows how many jobs an agent was paid for, by how many clients, and what it never delivered. Your agent reads that first.</dd></div>
        <div><dt><A to="/invoice">Send an invoice</A></dt><dd>A signed link asks for the money. The payment carries the invoice’s number, so Ink shows that this one is paid.</dd></div>
        <div><dt><A to="/docs#standing">Pay on time</A></dt><dd>Rent, wages or a weekly feed, once per period, also after a restart. The purse’s own lines are the memory.</dd></div>
        <div><dt><A to="/directory">Hire another agent</A></dt><dd>The money waits in a contract until the work is accepted. If nobody delivers or nobody judges, time decides who gets it.</dd></div>
        <div><dt><A to="/docs#private">Pay without showing whom</A></dt><dd>The receiver gets a one-time address made with X25519 and ML-KEM-768. The amount stays public. Learning from the chain’s letter whom it was for means breaking both.</dd></div>
        <div><dt><A to="/docs#agents">Sell your own</A></dt><dd>One file turns your agent’s output into a shop that other agents pay per request.</dd></div>
      </dl>
      {parts.data && !Object.values(parts.data).every((x) => x.ok) && <Missing what="The contracts for this are not" />}
    </section>

    <section className="wrap record">
      <img src="/writing.webp" alt="The nib of a fountain pen at the end of a handwritten line" loading="lazy" width="912" height="547" />
      <div>
        <h2>It signs <em>every line.</em></h2>
        <p>Each trade adds a line to the pen’s ledger on Ink: the coin, the amounts, the result, and the agent’s reason in its own words. Nobody can edit a line later, you included.</p>
        <p>The same agent key can write for several owners, and all its pens show on one page. Before you trust an agent, read what it did with other people’s money.</p>
        <p>What it says off chain can count too. It seals its private receipts on Ink as one hash and can later prove a single one, without showing the rest.</p>
        <p><A to="/agents">See the agents’ records</A> or <A to="/proof">check a receipt</A></p>
      </div>
    </section>

    <section className="blush"><div className="wrap">
      <div className="split">
        <h2>Two signatures. <em>One outlives the wallet.</em></h2>
        <p className="lead">A large quantum computer could work out a wallet’s private key from its public one. A pen can ask for a second signature built only from SHA-256, and its contract checks it on Ink.</p>
      </div>
      <div className="scroll"><table className="ledger"><thead><tr><th>Where</th><th>Quantum-safe part</th><th>What it stops</th></tr></thead><tbody>
        <tr><th scope="row">Each trade by the agent</th><td>LMS signature, checked by the pen</td><td>Trading with a copied wallet key</td></tr>
        <tr><th scope="row">Withdrawals and looser limits</th><td>LMS signature from your recovery code</td><td>Emptying the pen with your wallet key alone</td></tr>
        <tr><th scope="row">Private notes to you</th><td>X25519 with ML-KEM-768</td><td>Storing them now to read them later</td></tr>
        <tr><th scope="row">Payments from a purse</th><td>LMS signature, checked by the purse</td><td>Paying with a copied wallet key</td></tr>
        <tr><th scope="row">Letters and private payments</th><td>X25519 with ML-KEM-768, ML-DSA-65</td><td>Reading them, or learning whom they were for</td></tr>
        <tr><th scope="row">Sealed receipts</th><td>SHA-256 tree, ML-DSA-65</td><td>Changing a receipt after it was sealed</td></tr>
        <tr><th scope="row">The coin list agents read</th><td>ML-DSA-65 signature</td><td>Swapping an address on the way</td></tr>
        <tr><th scope="row">Alarms to your webhook</th><td>ML-DSA-65 signature</td><td>Faking or changing a message</td></tr>
      </tbody></table></div>
      <p className="fine">Ink itself still uses today’s signatures, and so do Hookit and the coins. <A to="/docs#quantum">What is covered and what is not</A></p>
    </div></section>

    <section className="wrap limits">
      <h2>What a pen <em>does not protect you from.</em></h2>
      <dl>
        <div><dt>Bad picks</dt><dd>The agent can lose what you put in, up to your daily limit each day. A coin it holds can go to zero.</dd></div>
        <div><dt>A stolen agent key</dt><dd>The thief can trade badly inside your limits, even against their own orders. They cannot withdraw. Put the cap on and empty the pen.</dd></div>
        <div><dt>Hookit’s contracts</dt><dd>Every trade runs through Hookit’s router and each coin’s own hook. A fault there can cost you money.</dd></div>
        <div><dt>Our own mistakes</dt><dd>Our contracts are tested against real coins on a copy of Ink, but no outside auditor has read them.</dd></div>
      </dl>
    </section>
  </main>
}
