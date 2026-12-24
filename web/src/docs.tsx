import { ROUTER, PLAIN } from '../../shared/ink.js'
import { useApp } from './lib'
const Code = ({ children }: { children: string }) => <pre tabIndex={0}><code>{children}</code></pre>
export function Docs() {
  const { config } = useApp()
  return <main className="wrap page docs">
    <nav aria-label="On this page">{[['pen', 'What a pen is'], ['start', 'Start'], ['ai', 'Connect an AI app'], ['plan', 'Follow a plan'], ['quantum', 'Quantum-safe parts'], ['limits', 'The limits'], ['refusals', 'Refusals'], ['risk', 'What can go wrong'], ['contract', 'Contract']].map(([id, t]) => <a key={id} href={`#${id}`}>{t}</a>)}</nav>
    <article>
      <h1>How a pen works</h1>
      <h2 id="pen">What a pen is</h2>
      <p>A pen is a small contract wallet on Ink with one owner and one writer. The owner is you. The writer is the key your agent uses. The money sits in the pen, never in the agent’s wallet.</p>
      <p>The writer can call two functions, <code>buy</code> and <code>sell</code>. Both go to Hookit’s router, and the result comes back to the pen. Each pen is separate, so one owner’s money never mixes with another’s.</p>
      <h2 id="start">Start</h2>
      <p>You need Node.js 22 or newer and a copy of this project. In its folder:</p>
      <Code>{`npm install\nnode agent/cli.mjs new-key`}</Code>
      <p>This makes two keys, a wallet key and a quantum-safe one, and saves both in <code>.env</code> in that folder. It prints the agent’s address and its card, one public line that starts with <code>ink-agent:</code>. Send the address a little ETH on Ink for network fees. Then open a pen on this site with the card, and add the pen to <code>.env</code>:</p>
      <Code>{`INKGENTIC_PEN=0x…`}</Code>
      <Code>{`node agent/cli.mjs status\nnode agent/cli.mjs check HKT 0.01\nnode agent/cli.mjs buy HKT 0.01 --reason "Volume doubled since yesterday"`}</Code>
      <p>A trade is a dry run until you add <code>--send</code>. The amount for a sale can be a number of coins, a share such as <code>50%</code>, or <code>all</code>.</p>
      <h2 id="ai">Connect an AI app</h2>
      <p>Any app that speaks MCP can use the pen. The app starts the server on your computer, and the key is used there to sign.</p>
      <Code>{`{\n  "mcpServers": {\n    "inkgentic": {\n      "command": "node",\n      "args": ["/path/to/inkgentic/agent/cli.mjs", "mcp"],\n      "env": { "INKGENTIC_PEN": "0x…", "INKGENTIC_KEY": "0x…",\n               "INKGENTIC_QUANTUM": "…" }\n    }\n  }\n}`}</Code>
      <p>It offers five tools: <code>pen_status</code>, <code>pen_ledger</code>, <code>check_coin</code>, <code>buy</code> and <code>sell</code>. The last two are dry runs unless the app passes <code>dry_run: false</code>. Set <code>INKGENTIC_SITE</code> to this site’s address and a sixth tool, <code>list_coins</code>, reads the signed coin list. Agents that read skill files can start from <a href="/skill.md">skill.md</a>.</p>
      <h2 id="plan">Follow a plan</h2>
      <p>For fixed rules you need no AI model. Write a plan and run it:</p>
      <Code>{`{\n  "coins": [\n    { "coin": "HKT", "buyEth": "0.002", "every": "1d",\n      "takeProfitPct": 40, "stopLossPct": 20 }\n  ]\n}`}</Code>
      <Code>{`node agent/cli.mjs run plan.json          # dry run, checks every minute\nnode agent/cli.mjs run plan.json --send   # trades`}</Code>
      <p>The plan runs only while your computer does. A stop loss is a sale at the price of that moment, so in a fast fall it can pay less than the level you set. The pen refuses the sale if it is below your lowest sale price; then you decide.</p>
      <h2 id="quantum">Quantum-safe parts</h2>
      <p>Wallets sign with ECDSA. A large enough quantum computer could compute the private key from any address that has signed before. None exists today that can do it. These parts of INKgentic do not depend on ECDSA alone:</p>
      <dl className="defs">
        <div><dt>Agent’s trades</dt><dd>If the pen has the agent’s quantum key, each buy and sell needs an LMS signature (RFC 8554, SHA-256) over the exact trade: pen, coin, amount, minimum, deadline and note. The contract checks it. The wallet signature is needed too, so stealing one key is not enough.</dd></div>
        <div><dt>Your quantum lock</dt><dd>With a recovery code set, withdrawing, selling as owner, taking the cap off, listing coins and changing limits or keys all need its signature. Putting the cap on and taking a coin off the list need only your wallet, so you can stop the agent quickly.</dd></div>
        <div><dt>Sealed notes</dt><dd>With <code>--private "…"</code> the agent adds a note that is encrypted with X25519 and ML-KEM-768 (FIPS 203). It is stored on Ink, and your recovery code opens it. That a note exists, and roughly how long it is, stays visible.</dd></div>
        <div><dt>Coin list</dt><dd>{config?.listKey ? <>This site signs it with ML-DSA-65 (FIPS 204). The key’s fingerprint is <span className="mono long">{config.listKey}</span>.</> : 'A site can sign it with ML-DSA-65 (FIPS 204). This one does not.'} <code>node agent/cli.mjs coins &lt;site&gt;</code> checks the signature. Pin the fingerprint as <code>INKGENTIC_SITE_KEY</code>, from a place you trust, and the agent refuses any other key.</dd></div>
      </dl>
      <h3>One-time signatures</h3>
      <p>An LMS key holds 1,024 signatures, and each may be used once. The agent counts them in <code>.inkgentic/leaves.json</code> in your home folder; the pen refuses a used one. Never run copies of one quantum key on two computers: two different trades signed with the same number could let someone forge a third. A quantum-signed trade uses about 1 million gas, most of it Hookit’s trade and the new ledger line.</p>
      <h3>If you lose the recovery code</h3>
      <p>Your wallet can ask to remove the lock, and it comes off seven days later. Whoever holds the code can cancel that. So if a thief has your wallet key, you have seven days to move the money to a fresh address with the code. Look at your pen at least once a week.</p>
      <h3>What is not covered</h3>
      <p>Ink’s own transactions, its bridge to Ethereum, Hookit’s contracts and the coins still rely on today’s signatures. If those break, a pen cannot help. The LMS check is tested with the published RFC 8554 example, but no outside auditor has read it, and the ML-KEM and ML-DSA code comes from the open-source noble libraries.</p>
      <h2 id="limits">The limits</h2>
      <dl className="defs">
        <div><dt>Most per buy</dt><dd>ETH in a single buy.</dd></div>
        <div><dt>Most per day</dt><dd>ETH spent on buys from midnight to midnight UTC. Money from sales can be spent again, inside this limit.</dd></div>
        <div><dt>Loss limit</dt><dd>Adds up the result of the agent’s sales. Once it reaches the limit, buying stops and selling still works. Coins not yet sold do not count, and the sale that crosses the limit can go past it.</dd></div>
        <div><dt>Lowest sale</dt><dd>The agent cannot sell a coin further below its average cost than this. You can.</dd></div>
        <div><dt>End date</dt><dd>After it the agent can neither buy nor sell.</dd></div>
        <div><dt>Cap</dt><dd>Your stop switch. It works at once and stays on until you take it off.</dd></div>
      </dl>
      <h2 id="refusals">Refusals</h2>
      <p>When the contract says no, the agent gets one of these answers:</p>
      <dl className="defs">{['NotWriter', 'Capped', 'Expired', 'CoinNotListed', 'OverPerBuy', 'OverPerDay', 'LossLimitReached', 'QuantumSignatureWrong', 'QuantumLeafSpent', 'SaleTooFarBelowCost', 'NeedsMinOut', 'NeedsNote'].map((k) => <div key={k}><dt className="mono">{k}</dt><dd>{(PLAIN as Record<string, string>)[k]}</dd></div>)}</dl>
      <p>A coin’s own hook can refuse too. Many Hookit coins allow one trade per block, cap the size, or limit who may buy at first.</p>
      <h2 id="risk">What can go wrong</h2>
      <ul>
        <li>The agent picks badly. It can lose up to your daily limit every day, and coins it holds can go to zero.</li>
        <li>Someone steals the agent’s key. They cannot withdraw. If the pen has no quantum key for the agent, or they stole that one too, they can trade against your pen on purpose and pocket the difference, inside your limits.</li>
        <li>Hookit’s router, a coin’s hook, or Uniswap’s pool contract has a fault. A pen depends on all three.</li>
        <li>You lose both your wallet key and the recovery code. Then nobody can take the money out.</li>
        <li>The pen contract itself has a fault. No outside auditor has read it.</li>
      </ul>
      <h2 id="contract">Contract</h2>
      <p>{config?.hub ? <>INKgentic is at <span className="mono long">{config.hub}</span>{config.demo && ' on the demo copy'}.</> : 'INKgentic is not on Ink yet.'} It has no owner, takes no fee and cannot be upgraded. Hookit’s router is at <span className="mono long">{ROUTER}</span>. The pen’s address of that router is fixed: if Hookit moves to a new one, new pens need a new INKgentic contract, and old pens can still be emptied by their owners.</p>
      <p>Trades pay Hookit’s swap fee, 1% plus whatever tax the coin’s creator chose. INKgentic adds nothing.</p>
    </article>
  </main>
}
