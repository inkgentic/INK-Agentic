#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { appendFileSync, chmodSync, existsSync, readFileSync } from 'node:fs'
import { createKeyring } from './keyring.mjs'
import { newId, newMaster, toCard } from '../shared/quantum.js'
import { toHex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { connect, explain, Plain, signedCoins } from './core.mjs'

const HELP = `inkgentic: trade with a pen on Ink

  new-key                          make the agent's two keys, saved in .env here
  card                             show the public line you give to the owner
  status                           limits, ETH and holdings
  ledger                           latest trades and reasons
  check <coin> [eth]               live quote and round-trip cost
  buy <coin> <eth> --reason "…"    dry run; add --send to trade
  sell <coin> <amount|50%|all> --reason "…"
       add --private "…" to either for a note only the owner can read
  coins <site>                     a site's coin list, after checking its signature
  run <plan.json>                  follow a plan; dry run unless --send, --once for one pass
  mcp                              start the MCP server for an AI app

Reads INKGENTIC_PEN, INKGENTIC_KEY, INKGENTIC_QUANTUM and INKGENTIC_RPC from the environment or .env.`

async function main() {
  const { values: o, positionals: [cmd, a, b] } = parseArgs({ allowPositionals: true, options: { reason: { type: 'string' }, private: { type: 'string' }, key: { type: 'string' }, send: { type: 'boolean' }, once: { type: 'boolean' }, slippage: { type: 'string' } } })
  const print = (x) => console.log(JSON.stringify(x, null, 2))
  if (cmd === 'new-key') {
    if (process.env.INKGENTIC_KEY || process.env.INKGENTIC_QUANTUM) throw new Plain('There are already agent keys here. Remove them yourself first if you want new ones.')
    const key = generatePrivateKey(), quantum = `${toHex(newId()).slice(2)}:${toHex(newMaster()).slice(2)}`, had = existsSync('.env')
    appendFileSync('.env', `${had ? '\n' : ''}INKGENTIC_KEY=${key}\nINKGENTIC_QUANTUM=${quantum}\n`, { mode: 0o600 })
    if (!had) chmodSync('.env', 0o600)
    const ring = createKeyring(quantum, process.env.INKGENTIC_STATE, { fresh: true })
    return console.log(`Agent address: ${privateKeyToAccount(key).address}\n\nGive the owner this line. It is public:\n${toCard(privateKeyToAccount(key).address, await ring.key())}\n\nBoth keys are in .env and nowhere else. Send the address a little ETH on Ink for network fees.`)
  }
  if (cmd === 'card') {
    if (!process.env.INKGENTIC_KEY || !process.env.INKGENTIC_QUANTUM) throw new Plain('There are no agent keys here. Make them with new-key.')
    const k = process.env.INKGENTIC_KEY
    return console.log(toCard(privateKeyToAccount(k.startsWith('0x') ? k : `0x${k}`).address, await createKeyring(process.env.INKGENTIC_QUANTUM, process.env.INKGENTIC_STATE).key()))
  }
  if (cmd === 'coins') {
    const r = await signedCoins(a ?? process.env.INKGENTIC_SITE ?? 'http://localhost:4173', o.key ?? process.env.INKGENTIC_SITE_KEY)
    console.log(`Signature is valid. Key ${r.signedBy}${r.pinned ? ' (the one you pinned)' : '\nPin it: put INKGENTIC_SITE_KEY=<this key> in .env'}`)
    return console.table(r.coins.slice(0, 20).map((c) => ({ symbol: c.symbol, address: c.address, poolUsd: Math.round(c.liquidity), today: `${c.change24h.toFixed(1)}%` })))
  }
  if (cmd === 'mcp') return (await import('./mcp.mjs')).serve()
  if (!cmd || cmd === 'help') return console.log(HELP)
  const agent = connect(), slippagePct = o.slippage ? Number(o.slippage) : 3
  if (cmd === 'status') return print(await agent.status())
  if (cmd === 'ledger') return print(await agent.ledger())
  if (cmd === 'check' && a) return print(await agent.check(a, b))
  if ((cmd === 'buy' || cmd === 'sell') && a && b) return print(await agent.trade(cmd, { coin: a, amount: b, reason: o.reason, privateNote: o.private, slippagePct, dryRun: !o.send }))
  if (cmd === 'run' && a) {
    const { readPlan, step } = await import('./plan.mjs')
    const rules = readPlan(JSON.parse(readFileSync(a, 'utf8')))
    console.log(o.send ? 'Trading with real money.' : 'Dry run. Add --send to trade.')
    for (;;) {
      await step(agent, rules, { dryRun: !o.send }).catch((e) => console.log(explain(e)))
      if (o.once) return
      await new Promise((r) => setTimeout(r, 60_000))
    }
  }
  throw new Plain(HELP)
}
main().catch((e) => { console.error(explain(e)); process.exitCode = 1 })
