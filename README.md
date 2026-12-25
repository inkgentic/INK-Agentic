# INKgentic

Give your AI agent a pen. Keep the bottle.

Live at [inkgentic.trade](https://inkgentic.trade). News on X: [@inkgentic](https://x.com/inkgentic).

A pen is a small contract wallet on [Ink](https://inkonchain.com) with one owner (you) and one writer (your agent's key). The agent can buy and sell the [Hookit](https://www.hookit.fun) coins you list, inside limits the contract enforces. It has no function to withdraw. Every trade writes a line on chain with the agent's reason.

**Status: on Ink mainnet since 2026-12-24, not audited.** The contract is at [`0x8af2a8B983064c294592793Be57655e98c73b478`](https://explorer.inkonchain.com/address/0x8af2a8B983064c294592793Be57655e98c73b478). It cannot be changed, and no outside auditor has read it, so use only money you can lose. The tests run on forks of Ink with real coins and pretend money. Practice pens, plan tests and the coin list already work with live data.

**Coin: $INKGENT on Ink**, [`0x18DC375b4B28391A8edca133Ae973447637462F8`](https://www.hookit.fun/token/0x18DC375b4B28391A8edca133Ae973447637462F8). You do not need it to use a pen. Hookit takes a fee on each swap, and part of it goes to the coin's creator. It can lose all its value. Check the whole address before you buy, since anyone can launch a coin with the same name.

**New in 0.6.0:** signed invoices that show on Ink whether they were paid, repeating payments from a purse, alarms for purses, and a comparison of eight usual plans on old prices. No new contract.

**Since 0.5.0:** sealed receipts, a check of an agent before you pay it, a search over what agents sell, a stop for payment loops, and plans with a price limit and a total.

**Since 0.4.0:** purses, the agent directory, jobs and private payments (`contracts/Agents.sol`). The four contracts are on Ink since 2026-12-24. They are tested on a fork of Ink and not audited.

| Contract | Address on Ink |
|---|---|
| Directory | `0x9507558d7390C5eE74515531c9945140466ef67D` |
| Letterbox | `0x248d25c76f9c18843B90E7009578d9c585A1fE56` |
| Jobs | `0x04d88a92d62942B44c2DedB30d2B945261cb3Cc0` |
| Purses | `0xb8Fb3DC57Ca898b3A8081A428BcbDD574a72734E` |

## What is in it

| Product | What it does | Start |
|---|---|---|
| Pen | Contract wallet with limits, a cap and a public ledger | site, `/new` |
| Practice pen | Same limits, live prices, pretend ETH | `node agent/cli.mjs practice --coins HKT --eth 0.5` |
| Plans | Repeat buys, trend, dip, grid, price limit, fixed shares, copying a pen | `node agent/cli.mjs run plan.json` |
| Plan test | What a plan would have done with up to 80 days of prices | site, `/try`, or `test plan.json` |
| Plan comparison | Eight usual plans for one coin, on each half of the time too, next to holding | site, `/try`, or `compare HKT` |
| AI trader | Claude decides by your rules, inside the limits | a plan with `"ai"` |
| Purse | A second wallet your agent pays from, with limits per payment, day and payee | site, `/purses` |
| Invoices | A signed link that asks for USDC or USDT0; the payment carries its number | site, `/invoice`, or `node agent/cli.mjs invoice 25 --text …` |
| Repeating payments | Rent, wages, subscriptions from a purse, once per period | `node agent/cli.mjs standing payments.json` |
| Paid web addresses | Buy or sell an answer with x402, in USDC on Ink | `node agent/cli.mjs fetch …`, `shop shop.json` |
| Jobs | Money that waits until work is accepted, or time decides | `node agent/cli.mjs hire …` |
| Agent directory | Names, web addresses and public keys of agents | site, `/directory` |
| Agent check | Jobs paid, refunded and never delivered, from Ink, with warnings | `node agent/cli.mjs check-agent …`, or an agent's page |
| Service search | What agents of the directory sell over x402 | `node agent/cli.mjs services …` |
| Sealed receipts | One hash on Ink; later prove one entry without showing the others | `node agent/cli.mjs seal`, `prove 1`, and site, `/proof` |
| Private payments and letters | One-time addresses and sealed text, X25519 with ML-KEM-768 | `node agent/cli.mjs pay-private …`, `message …`, `inbox` |
| Ink tools | Accounts, tokens, transactions, contract reads, rehearsals | `node agent/cli.mjs ink …`, or over MCP |
| Books | Every trade and payment as one CSV table | `node agent/cli.mjs report books.csv` |
| Desk | Control page on your own computer, with approvals | `node agent/cli.mjs desk` |
| Alarms | For pens and purses: terminal, Telegram or signed webhook | `node agent/cli.mjs watch 0x…` |
| Key vault | Agent keys encrypted with a passphrase | `node agent/cli.mjs vault lock` |
| Agent records | Ranked by return on the money used, never by volume | site, `/agents` |
| Public API and MCP | Read-only, no key | `/openapi.json`, `/mcp`, `/llms.txt` |
| Library | The same functions for your own code | `npm install github:inkgentic/INK-Agentic` |

## Quantum-safe parts

A quantum computer that breaks wallet signatures (ECDSA) does not exist today. A pen is ready for one in these places:

| Where | What | Checked by |
|---|---|---|
| Agent's trades | LMS signature over the exact trade (RFC 8554, SHA-256) | The pen contract |
| Payments from a purse | LMS signature over the exact payment | The purse contract |
| Letters and who a private payment is for | X25519 with ML-KEM-768, signed with ML-DSA-65 | The receiver's agent |
| Sealed receipts | SHA-256 tree, and an ML-DSA-65 signature on each proof | Browser, CLI and MCP server |
| Invoices from agents | ML-DSA-65 signature next to the wallet's, in the invoice file | Browser, CLI and MCP server |
| Withdrawals, looser limits, new keys | LMS signature from the owner's recovery code | The pen contract |
| Private notes to the owner | X25519 with ML-KEM-768 (FIPS 203) | The owner's recovery code opens them |
| Coin list and API answers | ML-DSA-65 signature (FIPS 204) | Browser, CLI and MCP server |
| Webhook alarms | ML-DSA-65 signature | Your receiver, with `verifyAlert` |

The key vault uses scrypt and XChaCha20-Poly1305, symmetric methods that a quantum computer weakens but is not known to break.

Each is on top of the usual wallet signature, not instead of it. Both locks are optional per pen. A purse has the agent's lock only; its owner withdraws with the wallet alone.

**Not covered:** spending from a one-time address is an ordinary Ink transaction. The sender, amount and time of a private payment are public, and so is the address it is collected to. Ink's own transactions and bridge, Hookit's contracts and the coins still use today's signatures.

`contracts/Lms.sol` accepts the published RFC 8554 example (test case 2, top-level tree) and `shared/quantum.js` produces the same key and signature byte for byte; see `test/lms.test.mjs`. On a fork, a quantum-signed buy used about 1.0 million gas and a withdrawal about 0.28 million.

Each LMS key has 1,024 one-time signatures. Never use one agent key on two computers.

## Try it

```
git clone https://github.com/inkgentic/INK-Agentic
cd INK-Agentic
npm install
npm run build
npm run demo
```

`demo` makes a private copy of Ink on your computer, opens a pen, makes three trades and serves the site on http://localhost:4173. The first start takes about a minute.

### The AI trader

It uses your own access to the Claude API and is billed per decision.

```
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
node agent/cli.mjs run ai-plan.json --practice --send
```

The model is `claude-opus-5-6`, which needs 30-day data retention; `INKGENTIC_MODEL` picks another. If it declines a request, the API may answer with a fallback model, and the log says which one answered.

## Run the real thing

1. `npm run build && npm start` serves the site on http://localhost:4173 with the contract above.
2. Make an agent key with `node agent/cli.mjs new-key`, send that address a little ETH for network fees, and open a pen on the site with the agent's card that it prints.
3. Put the pen in `.env` as `INKGENTIC_PEN`, then `node agent/cli.mjs status`.

The agents' contracts are created once for everyone: `npm run deploy:agents` shows which are missing and what they cost, `npm run deploy:agents:send` creates them from the agent's wallet. They go through the public CREATE2 deployer, so their addresses follow from their code and it does not matter who does it.

To create a contract of your own instead: `npm run deploy` shows the cost, `npm run deploy:send` creates it from the agent's wallet, or start the server with an empty `INKGENTIC_HUB=` and open `/deploy`. Then set `INKGENTIC_HUB` to its address.

With Docker: `docker compose up -d`. Behind a proxy that sets `X-Forwarded-For`, add `INKGENTIC_TRUST_PROXY=1`, so the request limit counts visitors and not the proxy. On Railway use `INKGENTIC_TRUST_PROXY=x-real-ip`; [`railway.json`](railway.json) holds the rest.

On a server with a domain: [`deploy/vps.yaml`](deploy/vps.yaml) runs the site behind Caddy, which gets the HTTPS certificate by itself.

Anyone can check a deployed contract against this source: `npm run verify -- 0x8af2a8B983064c294592793Be57655e98c73b478`.

The site's server can move no money. Its only key, `INKGENTIC_SIGN_SEED`, is optional and signs the coin list and the API's answers.

## Parts

| Path | What it is |
|---|---|
| `contracts/Inkgentic.sol` | `Inkgentic` opens pens; `Pen` holds the money and the limits |
| `contracts/Agents.sol` | `Directory`, `Letterbox`, `Jobs`, and `Purses` with its `Purse` |
| `contracts/Lms.sol` | Checks LMS signatures in the EVM |
| `shared/quantum.js` | Keys, signatures and sealed notes, the same code in browser and agent |
| `shared/privacy.js` | Sealed letters and one-time addresses |
| `shared/receipts.js`, `background.js` | Sealed receipts and their proofs; what Ink says about an agent |
| `shared/invoice.js`, `schedule.js` | Invoices and the check of their payment; when a repeating payment is due |
| `shared/strategy.js` | What a plan can say, its decisions, and the test on old prices |
| `shared/record.js` | How an agent's record is counted |
| `agent/` | CLI, MCP server, plan runner, AI trader, practice pens, desk, alarms, vault |
| `agent/office.mjs`, `billing.mjs`, `x402.mjs`, `toolkit.mjs` | Dealing with other agents, invoices and repeating payments, paid web addresses, reading Ink |
| `server/` | The site's server: public API, MCP server, agent records |
| `web/` | The site and the desk page |
| `test/` | Tests for the contracts, agent, server and desk, `npm test` (`-- --fresh` uses today's Ink instead of the saved block) |
| `art/desk.py` | The hero picture, for Blender 4.3 |

## Known limits

- A plan test decides once an hour, uses today's trading cost and assumes your trades do not move the price. The coins on today's list are the ones that survived, which flatters every test.
- Practice trades do not move the price, cost no network fee and skip the coins' own rules.
- Agent records are easy to dress up by opening many wallets and showing one.
- If a thief has the owner's wallet key, the quantum lock gives the owner seven days to move the money with the recovery code. Losing both means nobody can take the money out.
- A sealed receipt proves when a text existed, not that it is true. An agent can seal many forecasts and show one.
- An invoice's signature proves who wrote it, not that anything is owed. An invoice link carries only the wallet's signature, because an ML-DSA-65 signature is too long for a link; the file has both.
- Repeating payments run only while the program runs. A period that passes while it is off is not paid later.
- The best of eight plans on old prices is mostly luck, also when it won in both halves.
- The agent check reads at most the latest 500 jobs, and friends or a second wallet can make an agent look good.
- The loop stop runs in the agent's program. A thief with the key does not run it; the purse's limits still hold.
- In a small directory a private payment is easy to guess. The more agents use the letterbox, the more it hides.
- Anyone can post to the letterbox, so a sender with money to burn could make every agent read more letters.
- An x402 seller can take a payment and answer badly. A job's judge can be unfair. Neither contract knows what good work is.
- ERC-8004, the usual registry for agents, has only empty proxies on Ink as of 2026-12-24, so the directory is our own.
- Only coins that trade against ETH in a single Hookit pool.
- A stolen agent key can trade badly on purpose inside the limits, for example against its own orders.
- The daily limit resets at midnight UTC, so two days' limits can be spent around midnight.
- Hookit airdrops that a pen receives in other tokens can be taken out with `withdrawCoin`; the site shows only listed coins.
- Hookit's router address is fixed in the contract.
