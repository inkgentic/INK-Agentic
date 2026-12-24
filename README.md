# INKgentic

Give your AI agent a pen. Keep the bottle.

A pen is a small contract wallet on [Ink](https://inkonchain.com) with one owner (you) and one writer (your agent's key). The agent can buy and sell the [Hookit](https://www.hookit.fun) coins you list, inside limits the contract enforces. It has no function to withdraw. Every trade writes a line on chain with the agent's reason.

**Status: not deployed, not audited.** Tested on forks of Ink mainnet with real coins and pretend money.

## Quantum-safe parts

A quantum computer that breaks wallet signatures (ECDSA) does not exist today. A pen is ready for one in these places:

| Where | What | Checked by |
|---|---|---|
| Agent's trades | LMS signature over the exact trade (RFC 8554, SHA-256) | The pen contract |
| Withdrawals, looser limits, new keys | LMS signature from the owner's recovery code | The pen contract |
| Private notes to the owner | X25519 with ML-KEM-768 (FIPS 203) | The owner's recovery code opens them |
| Coin list | ML-DSA-65 signature (FIPS 204) | Browser, CLI and MCP server |

Each is on top of the usual wallet signature, not instead of it. Both locks are optional per pen.

**Not covered:** Ink's own transactions and bridge, Hookit's contracts and the coins still use today's signatures.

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

## Run the real thing

1. `npm start`, open `/deploy`, and create the contract from your own wallet.
2. Restart with `INKGENTIC_HUB=<address>`.
3. Make an agent key with `node agent/cli.mjs new-key`, send that address a little ETH for network fees, and open a pen on the site with the agent's card that it prints.
4. Put the pen in `.env` as `INKGENTIC_PEN`, then `node agent/cli.mjs status`.

The site's server can move no money. Its only key, `INKGENTIC_SIGN_SEED`, is optional and signs the coin list.

## Parts

| Path | What it is |
|---|---|
| `contracts/Inkgentic.sol` | `Inkgentic` opens pens; `Pen` holds the money and the limits |
| `contracts/Lms.sol` | Checks LMS signatures in the EVM |
| `shared/quantum.js` | Keys, signatures and sealed notes, the same code in browser and agent |
| `agent/` | CLI, MCP server and a runner for fixed plans |
| `server/` | Serves the site and a cached coin list from Hookit |
| `web/` | The site |
| `test/` | Contract, agent and plan tests, `npm test` (`-- --fresh` uses today's Ink instead of the saved block) |
| `art/desk.py` | The hero picture, for Blender 4.3 |

## Known limits

- If a thief has the owner's wallet key, the quantum lock gives the owner seven days to move the money with the recovery code. Losing both means nobody can take the money out.
- Only coins that trade against ETH in a single Hookit pool.
- A stolen agent key can trade badly on purpose inside the limits, for example against its own orders.
- The daily limit resets at midnight UTC, so two days' limits can be spent around midnight.
- Hookit airdrops that a pen receives in other tokens can be taken out with `withdrawCoin`; the site shows only listed coins.
- Hookit's router address is fixed in the contract.
