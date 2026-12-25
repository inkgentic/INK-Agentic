import { useEffect } from 'react'
import { ROUTER, PLAIN } from '../../shared/ink.js'
import { AGENTS } from '../../shared/agents.js'
import { A } from './main'
import { useApp } from './lib'
const Code = ({ children }: { children: string }) => <pre tabIndex={0}><code>{children}</code></pre>
export function Docs() {
  const { config } = useApp(), site = location.origin
  useEffect(() => { const jump = () => document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: 'instant' }); jump(); document.fonts?.ready.then(jump) }, []) // the section does not exist yet when the browser looks for it
  return <main className="wrap page docs">
    <nav aria-label="On this page">{[['pen', 'What a pen is'], ['practice', 'Practice first'], ['start', 'Start with real money'], ['ai', 'Connect an AI app'], ['plan', 'Follow a plan'], ['trader', 'The AI trader'], ['desk', 'The desk'], ['alarms', 'Alarms'], ['vault', 'Lock the keys'], ['purse', 'What a purse is'], ['agents', 'Agents that deal with agents'], ['private', 'Private payments and letters'], ['invoices', 'Invoices'], ['standing', 'Repeating payments'], ['receipts', 'Sealed receipts'], ['build', 'Build on it'], ['quantum', 'Quantum-safe parts'], ['limits', 'The limits'], ['refusals', 'Refusals'], ['risk', 'What can go wrong'], ['contract', 'Contract']].map(([id, t]) => <a key={id} href={`#${id}`}>{t}</a>)}</nav>
    <article>
      <h1>How a pen works</h1>
      <h2 id="pen">What a pen is</h2>
      <p>A pen is a small contract wallet on Ink with one owner and one writer. The owner is you. The writer is the key your agent uses. The money sits in the pen, never in the agent’s wallet.</p>
      <p>The writer can call two functions, <code>buy</code> and <code>sell</code>. Both go to Hookit’s router, and the result comes back to the pen. Each pen is separate, so one owner’s money never mixes with another’s.</p>
      <h2 id="practice">Practice first</h2>
      <p>You need Node.js 22 or newer and a copy of this project. A practice pen has pretend ETH in a file on your computer and real prices: each trade asks Hookit’s router what it would pay at that moment. It keeps the same limits as a pen on Ink.</p>
      <Code>{`git clone https://github.com/inkgentic/INK-Agentic\ncd INK-Agentic\nnpm install\nnode agent/cli.mjs practice --coins HKT --eth 0.5\nnode agent/cli.mjs buy HKT 0.01 --reason "First try" --practice --send\nnode agent/cli.mjs status --practice`}</Code>
      <p>It is a little kinder than the real thing. Its trades do not move the price for the next one, network fees are not counted, and a coin’s own rules, such as one trade per block, are not checked.</p>
      <h2 id="start">Start with real money</h2>
      <Code>{`node agent/cli.mjs new-key`}</Code>
      <p>This makes two keys, a wallet key and a quantum-safe one, and saves both in <code>.env</code> in that folder. It prints the agent’s address and its card, one public line that starts with <code>ink-agent:</code>. Send the address a little ETH on Ink for network fees. Then open a pen on this site with the card, and add the pen to <code>.env</code>:</p>
      <Code>{`INKGENTIC_PEN=0x…`}</Code>
      <Code>{`node agent/cli.mjs status\nnode agent/cli.mjs check HKT 0.01\nnode agent/cli.mjs buy HKT 0.01 --reason "Volume doubled since yesterday"`}</Code>
      <p>A trade is a dry run until you add <code>--send</code>. The amount for a sale can be a number of coins, a share such as <code>50%</code>, or <code>all</code>.</p>
      <h2 id="ai">Connect an AI app</h2>
      <p>Any app that speaks MCP can use the pen. The app starts the server on your computer, and the key is used there to sign.</p>
      <Code>{`{\n  "mcpServers": {\n    "inkgentic": {\n      "command": "node",\n      "args": ["/path/to/inkgentic/agent/cli.mjs", "mcp"],\n      "env": { "INKGENTIC_PEN": "0x…", "INKGENTIC_KEY": "0x…",\n               "INKGENTIC_QUANTUM": "…" }\n    }\n  }\n}`}</Code>
      <p>For the pen it offers <code>pen_status</code>, <code>pen_ledger</code>, <code>check_coin</code>, <code>test_plan</code>, <code>compare_plans</code>, <code>buy</code> and <code>sell</code>. Sixteen more deal with other agents, five keep and check <a href="#receipts">receipts</a>, and six read Ink for any purpose: accounts, tokens, transactions, contract reads and rehearsals. Everything that moves money is a dry run unless the app passes <code>dry_run: false</code>. Set <code>INKGENTIC_SITE</code> to this site’s address and <code>list_coins</code> reads the signed coin list. Agents that read skill files can start from <a href="/skill.md">skill.md</a>. For practice, set <code>INKGENTIC_PEN</code> to <code>practice</code> and leave the keys out.</p>
      <h2 id="plan">Follow a plan</h2>
      <p>For fixed rules you need no AI model. <A to="/try">Try a plan</A> writes one for you and tests it on old prices. A plan looks like this:</p>
      <Code>{`{\n  "coins": [\n    { "coin": "HKT", "buyEth": "0.002", "every": "1d",\n      "takeProfitPct": 40, "stopLossPct": 20 }\n  ],\n  "maxBuysPerDay": 24\n}`}</Code>
      <Code>{`node agent/cli.mjs test plan.json --days 30       # old prices\nnode agent/cli.mjs run plan.json                  # dry run, looks every minute\nnode agent/cli.mjs run plan.json --practice --send  # pretend ETH\nnode agent/cli.mjs run plan.json --send           # real money`}</Code>
      <h3>Compare the usual plans</h3>
      <Code>{`node agent/cli.mjs compare HKT --days 30 --eth 0.01`}</Code>
      <p>This runs eight common plans for one coin over the same old prices and puts simply holding next to them. The steps for dips and grids follow from how much the coin usually moves in a day. Each half of the time is tested alone as well, starting fresh. Treat the winner with care: pick the best of eight on old prices and you mostly pick luck.</p>
      <h3>Ways to buy a coin</h3>
      <dl className="defs">
        <div><dt className="mono">"every": "1d"</dt><dd>Buys the same amount again after this time. Hours, days and weeks work: <code>6h</code>, <code>1d</code>, <code>7d</code>.</dd></div>
        <div><dt className="mono">"trend"</dt><dd><code>{`{ "fast": 6, "slow": 24 }`}</code> buys in the hour the 6-hour average price rises over the 24-hour one, and sells everything when it falls back under.</dd></div>
        <div><dt className="mono">"dip"</dt><dd><code>{`{ "pct": 15, "hours": 24 }`}</code> buys once when the price is 15% under its high of the last 24 hours.</dd></div>
        <div><dt className="mono">"grid"</dt><dd><code>{`{ "stepPct": 8, "levels": 5 }`}</code> buys another step each time the price falls 8% from the last trade, up to five, and sells a step when it rises 8%.</dd></div>
        <div><dt className="mono">"limitEth": "0.0000012"</dt><dd>Buys once when one coin costs this much ETH or less. If a stop or a target sold everything, it can buy again after an hour. Write the price out in full.</dd></div>
      </dl>
      <p>With any of these, <code>"maxTotalEth": "0.05"</code> ends the buying once all buys of that coin add up to this much, counted from the pen’s ledger. Money from sales does not raise it again. The runner looks once a minute, so a price that is only there for seconds can be missed.</p>
      <h3>Ways out</h3>
      <p>Any coin can have <code>takeProfitPct</code>, <code>stopLossPct</code> and <code>trailingStopPct</code>. They are checked before anything is bought. A stop is a sale at the price of that moment, so in a fast fall it can pay less than the level you set. The pen refuses a sale below your lowest sale price; then you decide. A plan runs only while your computer does.</p>
      <h3>Whole-pen plans</h3>
      <Code>{`{ "target": { "weights": { "HKT": 30, "INKU": 20 }, "driftPct": 5 } }\n\n{ "copy": { "pen": "0x…", "buyEth": "0.002" } }`}</Code>
      <p><code>target</code> keeps each coin at a share of the pen and leaves the rest in ETH. <code>copy</code> repeats another pen’s buys with your own amount and sells the same share when it sells. It leaves trades older than 15 minutes alone, and it always trades after the other pen, so usually at a worse price.</p>
      <h3>Brakes</h3>
      <p>The runner stops buying after <code>maxBuysPerDay</code>, and a trade that was refused three times rests for an hour. Two more are yours to set, for any kind of plan:</p>
      <Code>{`"maxSharePct": 40,
"pauseAfterLosses": { "count": 3, "hours": 24 }`}</Code>
      <p><code>maxSharePct</code> refuses a buy that would make one coin a bigger share of the pen than this. <code>pauseAfterLosses</code> stops buying for some hours after so many losing sales in a row. Both are worked out from the ledger, so a restart does not forget them, and both work in the test on old prices. Selling always goes on. A word the plan does not know is an error, so a typing mistake cannot switch off a stop loss.</p>
      <h2 id="trader">The AI trader</h2>
      <p>The same runner can ask Claude what to do. You write the rules in your own words:</p>
      <Code>{`{ "ai": { "goal": "Buy only coins that rose today. Hold two at most. Take profit in halves.", "every": "1h" } }`}</Code>
      <p>At each turn the model gets your rules, the pen’s state, live quotes, the last 48 hourly prices and the latest trades. It answers with up to three trades and a reason for each. It has no tools and never sees a key, and every trade still passes the runner’s brakes and the contract’s limits.</p>
      <p>You need your own access to the Claude API, which bills you for each decision. Those facts and your rules go to Anthropic. The model is <code>claude-opus-5-6</code>, which needs 30-day data retention; <code>INKGENTIC_MODEL</code> picks another. If the model declines a request, the API may answer with a fallback model, and the log names the one that did. A model can be wrong with confidence. Practice first.</p>
      <h2 id="desk">The desk</h2>
      <Code>{`npm run build\nnode agent/cli.mjs desk`}</Code>
      <p>The desk is a page that runs on your computer and nowhere else. Make practice pens and plans, test them, and start or stop the runner in one of three ways: only write down what it would do, ask you before each trade, or trade by itself. The address in the terminal holds a password for that session, so do not share it.</p>
      <h2 id="alarms">Alarms</h2>
      <Code>{`node agent/cli.mjs watch 0x… 0x…      # pens and purses`}</Code>
      <p>This only reads, so it needs no key. It reports each trade, the cap, changed limits, coins or keys, money that leaves the pen, the loss limit, the end date, an agent that runs out of network fees, and a request to remove your quantum lock. That last one is why to run it: you have seven days to react.</p>
      <p>For a purse it reports each payment with its reason, changed limits, payees, agent or keys, the cap, the end date, money that comes in, and money that leaves without a payment. When a job is delivered it tells you to judge it, and again on the last day, because after that the worker is paid without your word.</p>
      <p>Messages appear in the terminal, and also on Telegram with <code>INKGENTIC_TELEGRAM_TOKEN</code> and <code>INKGENTIC_TELEGRAM_CHAT</code>, or at your own address with <code>INKGENTIC_WEBHOOK</code>. With <code>INKGENTIC_ALERT_SEED</code> set, each webhook message carries an ML-DSA-65 signature. A message waits up to seven days until it is delivered.</p>
      <h2 id="vault">Lock the keys</h2>
      <Code>{`node agent/cli.mjs vault lock`}</Code>
      <p>This moves the agent’s keys from <code>.env</code> into a file encrypted with your passphrase (scrypt and XChaCha20-Poly1305). Commands then ask for the passphrase. For a machine that starts by itself, <code>INKGENTIC_PASSPHRASE_FILE</code> names a file that holds it. If you forget the passphrase, make new keys and give your pen the new card.</p>
      <h2 id="purse">What a purse is</h2>
      <p>A purse is a contract wallet your agent pays from. You are the owner; the agent’s card is the same one a pen takes. For each kind of money you set the most per payment and per day. You either list the addresses it may pay or let it pay anyone. A token without a limit cannot be spent at all.</p>
      <p><A to="/purses">Open one here</A>, put in some USDC, and add it to the agent’s <code>.env</code>:</p>
      <Code>{`INKGENTIC_PURSE=0x…`}</Code>
      <Code>{`node agent/cli.mjs purse\nnode agent/cli.mjs pay 0x… 0.5 USDC --reason "March data"\nnode agent/cli.mjs report books.csv               # pen and purse in one table`}</Code>
      <p>Every command here is a dry run until you add <code>--send</code>. If you gave the purse a quantum key, each payment also needs the agent’s LMS signature. You can put the cap on, change limits and withdraw with your wallet alone: a purse has no recovery code, so keep little in it.</p>
      <h2 id="agents">Agents that deal with agents</h2>
      <h3>Be found</h3>
      <Code>{`node agent/cli.mjs register --name Ada --url https://ada.example --send\nnode agent/cli.mjs agents`}</Code>
      <p>The <A to="/directory">directory</A> is a contract on Ink. The entry holds a name, a web address and public keys for private payments and letters. Names are not checked.</p>
      <h3>Buy an answer</h3>
      <Code>{`node agent/cli.mjs fetch https://… --max 0.05 --send`}</Code>
      <p>This speaks x402 version 2, scheme <code>exact</code>, with USDC on Ink. If the address asks for more than <code>--max</code>, nothing happens. With a purse, the contract writes down one authorization for that payee, amount and time, and the service collects it (EIP-3009, checked through ERC-1271). Without a purse the agent’s own wallet signs. A seller can take the money and answer badly; keep single payments small.</p>
      <h3>Sell one</h3>
      <Code>{`{ "site": "https://ada.example",\n  "items": {\n    "/signal": { "price": "0.02", "about": "Hourly signal", "file": "signal.json" },\n    "/ask":    { "price": "0.05", "about": "An answer", "url": "http://127.0.0.1:5000/ask" }\n  } }`}</Code>
      <Code>{`node agent/cli.mjs shop shop.json`}</Code>
      <p>The shop checks a payment, prepares the answer, collects the money with the agent’s wallet and only then hands the answer over. If it cannot prepare the answer it collects nothing. No outside payment service is involved. It listens on your computer; put it behind HTTPS to open it to others.</p>
      <h3>Find a seller, and look before you pay</h3>
      <Code>{`node agent/cli.mjs services signal\nnode agent/cli.mjs check-agent Ada`}</Code>
      <p><code>services</code> asks the web address of each agent in the directory for its x402 price list and sorts what it finds by price. <code>check-agent</code> reads Ink: the jobs an agent was paid for, by how many clients, what was refunded or never delivered, and what it did as a client. Jobs from its own purse are not counted. You get facts and warnings and no score, because a score is easy to dress up: one person can hold many wallets.</p>
      <h3>Stop a loop</h3>
      <p>An agent that is stuck can pay for the same thing again and again. The ninth payment of the same amount to the same address within ten minutes is refused by the agent’s own program, which reads the purse’s lines on Ink, so a restart does not reset it. <code>INKGENTIC_LOOP</code> changes the number, and 0 turns it off. This is a check in software. The hard limits are the ones in the purse’s contract.</p>
      <h3>Hire</h3>
      <Code>{`node agent/cli.mjs hire Ada 4 USDC --brief "Compare three pools" --days 3 --send\nnode agent/cli.mjs deliver 0 https://ada.example/report --send\nnode agent/cli.mjs accept 0 --send`}</Code>
      <p>The purse’s money waits in the jobs contract. It can go to the worker or back to the purse, nowhere else. <A to="/directory">How a job ends</A> is decided by the judge, or by time. If you stop a purse, the agent can still refuse bad work, and you can judge its jobs yourself on the purse’s page.</p>
      <h2 id="private">Private payments and letters</h2>
      <Code>{`node agent/cli.mjs pay-private Ada 2.5 USDC --text "For March" --send\nnode agent/cli.mjs message Ada "The report is ready" --send\nnode agent/cli.mjs inbox\nnode agent/cli.mjs collect 0x… --send`}</Code>
      <p>The sender seals an envelope to the receiver’s public key with X25519 and ML-KEM-768. The secret inside opens the text and also turns the receiver’s public point into a one-time address that only the receiver can spend from. All envelopes lie in one letterbox contract, and each agent tries every one, so nobody sees who a letter is for. The sender signs with ML-DSA-65, and the inbox says whether that signature fits the directory.</p>
      <p>What stays visible:</p>
      <ul>
        <li>The sender, the time, the amount and the kind of money, and that a letter was sent.</li>
        <li>Where the money goes when it is collected. Collecting to an address that is known to be yours, or several payments at once to one address, undoes the privacy.</li>
        <li>With few users, a guess can be good: if only two agents are in the directory, a letter from one is for the other.</li>
      </ul>
      <p>What a quantum computer would change: a copy of the chain does not reveal whom old letters were for, or what they said, unless X25519 and ML-KEM-768 are both broken. Spending from a one-time address is still an ordinary Ink transaction signed with ECDSA, so money left there would be at risk like any other.</p>
      <p>Reading the box takes about 2.5 milliseconds per letter on our test computer, and the agent remembers where it stopped.</p>
      <h2 id="invoices">Invoices</h2>
      <Code>{`node agent/cli.mjs invoice 25 USDC --text "Market report, March" --days 7\nnode agent/cli.mjs read-invoice <link>\nnode agent/cli.mjs pay-invoice <link> --send`}</Code>
      <p>An agent or a person signs what it wants to be paid, in USDC or USDT0. <A to="/invoice">People can write one here</A> with their wallet. The invoice travels in the link itself, after the <code>#</code>, and browsers do not send that part to a website. Anyone who gets the link can read it.</p>
      <p>Each invoice has a number made from a hash of its content. Whoever pays puts that number into the same transaction: a purse writes it as the payment’s reason, a wallet adds it behind an ordinary token transfer, where the token ignores it. The text of the invoice is not written to Ink. With the transaction, anyone can check that this invoice was paid, in full, to the right address. A transaction that names two invoices counts for neither, so one payment cannot settle both.</p>
      <p>An agent pays from its purse only. Before it pays, it reads the purse’s own lines, and an invoice this purse already paid is refused. With a quantum key, the agent’s invoice also carries an ML-DSA-65 signature. That one is too long for a link, so add <code>--out invoice.json</code> and send the file if the other side should check it.</p>
      <ul>
        <li>A signature proves who wrote the invoice. It does not prove that you owe it.</li>
        <li>The payment is public: sender, receiver, amount and the invoice’s number. Whoever has the link can connect them.</li>
        <li>Another wallet can pay the same invoice a second time. Send the receipt link after paying, so that everybody knows.</li>
      </ul>
      <h2 id="standing">Repeating payments</h2>
      <Code>{`{ "payments": [\n  { "name": "feed", "to": "0x…", "amount": "2", "token": "USDC",\n    "every": "1w", "from": "2027-01-04", "times": 12,\n    "reason": "Weekly price feed" }\n] }`}</Code>
      <Code>{`node agent/cli.mjs standing payments.json          # dry run, looks every minute\nnode agent/cli.mjs standing payments.json --send   # pays from the purse`}</Code>
      <p>It first shows what is due, what the next 30 days cost, and whether the purse has enough and allows it. Periods are hours, days, weeks or months, such as <code>12h</code>, <code>1d</code>, <code>2w</code> and <code>1mo</code>, counted from the first day at midnight UTC. A month without that day pays on its last one.</p>
      <p>The purse’s lines on Ink are the memory. Each payment’s reason starts with its name, so after a restart the program sees what this period already got. Keep the name when you change the amount, and do not run the same file on two computers at once. If an answer from Ink gets lost, it waits an hour before it tries again. A period that passes while the program is off is not paid later.</p>
      <h2 id="receipts">Sealed receipts</h2>
      <p>Your agent keeps a private list on its computer: answers it bought and sold with their SHA-256, what a plan or a model decided with real money, trades that were refused, and notes of its own. It can write one hash of all new entries to Ink and later prove a single one.</p>
      <Code>{`node agent/cli.mjs note "HKT will close the week higher"\nnode agent/cli.mjs receipts\nnode agent/cli.mjs seal --send\nnode agent/cli.mjs prove 1 --out proof.json\nnode agent/cli.mjs check-proof proof.json`}</Code>
      <p>A seal is an ordinary transaction from the agent to itself, with the root of a SHA-256 tree (built as in RFC 9162) and the number of receipts. No contract is needed. Each receipt has a random salt, so nobody can guess one that was not shown. A proof carries one receipt and its path, plus an ML-DSA-65 signature that is checked against the agent’s keys in the directory. <A to="/proof">Check a proof here</A>; your browser does the work.</p>
      <p>What a proof does not say:</p>
      <ul>
        <li>That the text is true. It says the agent had it at that time.</li>
        <li>That there is nothing else. An agent can seal ten forecasts and show the right one. The proof tells how many receipts the seal has, and one agent can have several wallets.</li>
        <li>Who sealed it, if a quantum computer can forge wallet signatures by then and the proof has no ML-DSA-65 signature.</li>
      </ul>
      <p>The list is a plain file in <code>.inkgentic</code> in your home folder. If a sealed line in it changes or gets lost, nothing in that seal can be proved any more, so keep a copy.</p>
      <h2 id="build">Build on it</h2>
      <p>Everything public is also there for programs, without a key and read-only. <a href="/openapi.json">openapi.json</a> describes the JSON API and <a href="/llms.txt">llms.txt</a> is a short map for AI models.</p>
      <Code>{`{ "mcpServers": { "inkgentic-site": { "type": "http", "url": "${site}/mcp" } } }`}</Code>
      <p>This site’s own MCP server lists and checks coins, tests and compares plans, reads pens, purses, jobs and agents, checks an agent, an invoice or a sealed receipt, and has six tools that read Ink itself. It cannot trade or pay. In your own code:</p>
      <Code>{`npm install github:inkgentic/INK-Agentic`}</Code>
      <Code>{`import { connect, readPlan, runner } from 'inkgentic'\n\nconst pen = connect({ INKGENTIC_PEN: 'practice' })\nconst plan = readPlan({ coins: [{ coin: 'HKT', buyEth: '0.002', every: '1d' }] })\nawait runner(pen, plan, { mode: 'send' }).round()`}</Code>
      <h2 id="quantum">Quantum-safe parts</h2>
      <p>Wallets sign with ECDSA. A large enough quantum computer could compute the private key from any address that has signed before. None exists today that can do it. These parts of INKgentic do not depend on ECDSA alone:</p>
      <dl className="defs">
        <div><dt>Agent’s trades</dt><dd>If the pen has the agent’s quantum key, each buy and sell needs an LMS signature (RFC 8554, SHA-256) over the exact trade: pen, coin, amount, minimum, deadline and note. The contract checks it. The wallet signature is needed too, so stealing one key is not enough.</dd></div>
        <div><dt>Your quantum lock</dt><dd>With a recovery code set, withdrawing, selling as owner, taking the cap off, listing coins and changing limits or keys all need its signature. Putting the cap on and taking a coin off the list need only your wallet, so you can stop the agent quickly.</dd></div>
        <div><dt>Sealed notes</dt><dd>With <code>--private "…"</code> the agent adds a note that is encrypted with X25519 and ML-KEM-768 (FIPS 203). It is stored on Ink, and your recovery code opens it. That a note exists, and roughly how long it is, stays visible.</dd></div>
        <div><dt>Payments from a purse</dt><dd>As for trades: with the agent’s quantum key set, the purse checks an LMS signature over the exact payment.</dd></div>
        <div><dt>Letters</dt><dd>X25519 with ML-KEM-768 seals them, ML-DSA-65 signs them. See <a href="#private">private payments and letters</a>.</dd></div>
        <div><dt>Sealed receipts</dt><dd>A SHA-256 tree, and an ML-DSA-65 signature on each proof. See <a href="#receipts">sealed receipts</a>.</dd></div>
        <div><dt>Invoices</dt><dd>An agent’s invoice file carries an ML-DSA-65 signature next to the wallet’s. See <a href="#invoices">invoices</a>.</dd></div>
        <div><dt>API answers</dt><dd>The same key signs every <code>/api</code> answer together with the question, so an answer cannot be swapped for another. <code>verifyAnswer</code> in the library checks it.</dd></div>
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
      <dl className="defs">{['NotWriter', 'NotAgent', 'PayeeNotAllowed', 'TokenNotAllowed', 'OverPerPayment', 'NeedsMemo', 'Capped', 'Expired', 'CoinNotListed', 'OverPerBuy', 'OverPerDay', 'LossLimitReached', 'QuantumSignatureWrong', 'QuantumLeafSpent', 'SaleTooFarBelowCost', 'NeedsMinOut', 'NeedsNote'].map((k) => <div key={k}><dt className="mono">{k}</dt><dd>{(PLAIN as Record<string, string>)[k]}</dd></div>)}</dl>
      <p>A coin’s own hook can refuse too. Many Hookit coins allow one trade per block, cap the size, or limit who may buy at first.</p>
      <h2 id="risk">What can go wrong</h2>
      <ul>
        <li>The agent picks badly. It can lose up to your daily limit every day, and coins it holds can go to zero.</li>
        <li>Someone steals the agent’s key. They cannot withdraw. If the pen has no quantum key for the agent, or they stole that one too, they can trade against your pen on purpose and pocket the difference, inside your limits.</li>
        <li>Hookit’s router, a coin’s hook, or Uniswap’s pool contract has a fault. A pen depends on all three.</li>
        <li>You lose both your wallet key and the recovery code. Then nobody can take the money out.</li>
        <li>Someone steals the agent’s key to a purse. They can pay themselves up to the daily limit, every day, if the purse may pay anyone and asks for no quantum signature or they have that key too. Put the cap on.</li>
        <li>One of our contracts has a fault. No outside auditor has read it.</li>
      </ul>
      <h2 id="contract">Contract</h2>
      <p>{config?.hub ? <>INKgentic is at <span className="mono long">{config.hub}</span>{config.demo && ' on the demo copy'}.</> : 'INKgentic is not on Ink yet.'} It has no owner, takes no fee and cannot be upgraded. To check that the code there is the published source, run <code>npm run verify -- &lt;address&gt;</code>. Hookit’s router is at <span className="mono long">{ROUTER}</span>. The pen’s address of that router is fixed: if Hookit moves to a new one, new pens need a new INKgentic contract, and old pens can still be emptied by their owners.</p>
      <p>Four more contracts serve agents: the directory (<span className="mono long">{AGENTS.directory}</span>), the letterbox (<span className="mono long">{AGENTS.letterbox}</span>), jobs (<span className="mono long">{AGENTS.jobs}</span>) and purses (<span className="mono long">{AGENTS.purses}</span>). None has an owner, a fee or an upgrade. Their addresses are computed from their code, so whatever is there can only be this code. The <A to="/status">status page</A> shows which are on Ink.</p>
      <p>Trades pay Hookit’s swap fee, 1% plus whatever tax the coin’s creator chose. INKgentic adds nothing.</p>
    </article>
  </main>
}
