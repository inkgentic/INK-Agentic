#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { appendFileSync, chmodSync, existsSync, readFileSync } from 'node:fs'
import { createKeyring } from './keyring.mjs'
import { newId, newMaster, toCard } from '../shared/quantum.js'
import { toHex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { connect, explain, pickCoins, Plain, signedCoins } from './core.mjs'
import { unlock } from './vault.mjs'
import { HELP as OFFICE_HELP, mine as isOffice, run as office } from './office-cli.mjs'

const HELP = `inkgentic: trade with a pen on Ink

Start without money
  practice --coins HKT,INKU --eth 0.5    make a practice pen: real prices, pretend ETH
       also --name, --per-buy, --per-day, --max-loss, --days, --replace
  test <plan.json> --days 30             what a plan would have done with past prices
  compare <coin> --days 30 --eth 0.01    eight usual plans on the same old prices, and on each half
  desk                                   open the control page on this computer

Keys
  new-key                          make the agent's two keys, saved in .env here
  card                             show the public line you give to the owner
  vault lock                       move the keys from .env into an encrypted file
  vault show                       say which keys the vault holds, not the keys

Trade
  status                           limits, ETH and holdings
  ledger                           latest trades and reasons
  check <coin> [eth]               live quote and round-trip cost
  buy <coin> <eth> --reason "…"    dry run; add --send to trade
  sell <coin> <amount|50%|all> --reason "…"
       add --private "…" to either for a note only the owner can read
  run <plan.json>                  follow a plan; dry run unless --send, --once for one pass
       add --practice [name] to any of these to use a practice pen

Look
  watch <pen|purse> [more…]        tell me when something happens to them; --once for one look
  coins <site>                     a site's coin list, after checking its signature
  mcp                              start the MCP server for an AI app

${OFFICE_HELP}

Reads INKGENTIC_PEN, INKGENTIC_PURSE, INKGENTIC_KEY, INKGENTIC_QUANTUM and INKGENTIC_RPC from the environment or .env.`

const OPTIONS = Object.fromEntries(['reason', 'private', 'key', 'slippage', 'coins', 'eth', 'name', 'per-buy', 'per-day', 'max-loss', 'days', 'port', 'host', 'url', 'text', 'max', 'out', 'brief', 'judge', 'file', 'to'].map((k) => [k, { type: 'string' }]).concat(['send', 'once', 'replace', 'practice'].map((k) => [k, { type: 'boolean' }])))
const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch (e) { throw new Plain(e.code === 'ENOENT' ? `There is no file ${file}.` : `${file} is not valid JSON: ${e.message}`) } }
const money = (n) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`

async function main() {
  let parsed
  try { parsed = parseArgs({ allowPositionals: true, options: OPTIONS }) } catch (e) { throw new Plain(e.message.split('.')[0] + '. See: node agent/cli.mjs help') }
  const { values: o, positionals: [cmd, a, b, ...more] } = parsed, env = process.env
  const print = (x) => console.log(JSON.stringify(x, null, 2))
  if (o.practice) env.INKGENTIC_PEN = `practice:${o.name ?? 'main'}`
  if (!cmd || cmd === 'help') return console.log(HELP)

  if (cmd === 'practice') {
    const { newPractice } = await import('./practice.mjs')
    if (!o.coins) throw new Plain('Name the coins: node agent/cli.mjs practice --coins HKT,INKU --eth 0.5')
    const coins = await pickCoins(o.coins.split(',').map((x) => x.trim()).filter(Boolean)), name = o.name ?? 'main'
    newPractice({ name, coins, eth: o.eth, perBuy: o['per-buy'], perDay: o['per-day'], maxLoss: o['max-loss'], days: o.days ? Number(o.days) : undefined, replace: o.replace })
    return console.log(`Practice pen "${name}" has ${o.eth ?? '0.5'} pretend ETH and may trade ${coins.map((c) => c.symbol).join(', ')}.\n\nTry it:\n  node agent/cli.mjs buy ${coins[0].symbol} 0.01 --reason "First try" --send --practice${name === 'main' ? '' : ` --name ${name}`}`)
  }
  if (cmd === 'test' && a) {
    const { testPlan } = await import('../shared/testplan.js'), { fetchCandles } = await import('../shared/hookit.js'), { reader } = await import('../shared/ink.js')
    const limits = Object.fromEntries([['perBuy', 'per-buy'], ['perDay', 'per-day'], ['maxLoss', 'max-loss']].filter(([, k]) => o[k]).map(([n, k]) => [n, Number(o[k])]))
    const r = await testPlan({ client: reader(env.INKGENTIC_RPC || undefined), plan: readJson(a), days: Number(o.days ?? 30), eth: Number(o.eth ?? 0.1), limits, prices: fetchCandles, find: async (w) => (await pickCoins([w]))[0] })
    for (const t of r.trades.slice(-15)) console.log(`${new Date(t.t * 1000).toISOString().slice(0, 16)}  ${t.side.padEnd(4)} ${t.coin}  ${t.eth.toFixed(5)} ETH  ${t.reason}`)
    return console.log(`\n${Math.round(r.hours / 24)} days, ${r.buys} buys, ${r.sales} sales (${r.salesWithProfit} with a profit)\nPlan:              ${money(r.resultPct)}   (${r.startEth} -> ${r.endEth.toFixed(5)} ETH)\nBuying and holding: ${money(r.holdPct)}\nWorst drop:        -${r.worstDropPct.toFixed(2)}%${Object.keys(r.refused).length ? `\nRefused by limits:  ${Object.entries(r.refused).map(([k, n]) => `${k} ${n}×`).join(', ')}` : ''}\n\nPast prices say little about later ones. The test decides once an hour and uses today's trading cost.`)
  }
  if (cmd === 'compare' && a) {
    const { racePlans } = await import('../shared/testplan.js'), { fetchCandles } = await import('../shared/hookit.js'), { reader } = await import('../shared/ink.js')
    const r = await racePlans({ client: reader(env.INKGENTIC_RPC || undefined), coin: a, days: Number(o.days ?? 30), buyEth: Number(o.eth ?? 0.01), prices: fetchCandles, find: async (w) => (await pickCoins([w]))[0] })
    const row = (name, x) => ({ '': name, all: money(x.resultPct), 'first half': money(x.firstHalfPct), 'second half': money(x.secondHalfPct), 'worst drop': x.worstDropPct === undefined ? '' : `-${x.worstDropPct.toFixed(1)}%`, trades: x.trades ?? '' })
    console.log(`${r.coin}, ${r.days} days, ${r.buyEth} ETH per buy, a round trip costs ${r.roundTripCostPct.toFixed(1)}%`)
    console.table([...r.rows.map((x) => row(x.name, x)), row('Buy at the start and hold', r.holding)])
    return console.log(`${r.note}\n\nThe first one as a plan:\n${JSON.stringify(r.rows[0].plan)}`)
  }
  if (cmd === 'watch') {
    const { watcher } = await import('./watch.mjs')
    if (existsSync((await import('./vault.mjs')).vaultPath()) && env.INKGENTIC_PASSPHRASE_FILE) await unlock()
    const w = watcher([a, b, ...more].filter(Boolean).length ? [a, b, ...more].filter(Boolean) : [env.INKGENTIC_PEN, env.INKGENTIC_PURSE].filter(Boolean))
    for (;;) { await w.look(); if (o.once) return; await new Promise((r) => setTimeout(r, 60_000)) }
  }
  if (cmd === 'coins') {
    const r = await signedCoins(a ?? env.INKGENTIC_SITE ?? 'http://localhost:4173', o.key ?? env.INKGENTIC_SITE_KEY)
    console.log(`Signature is valid. Key ${r.signedBy}${r.pinned ? ' (the one you pinned)' : '\nPin it: put INKGENTIC_SITE_KEY=<this key> in .env'}`)
    return console.table(r.coins.slice(0, 20).map((c) => ({ symbol: c.symbol, address: c.address, poolUsd: Math.round(c.liquidity), today: `${c.change24h.toFixed(1)}%` })))
  }
  if (cmd === 'vault') {
    const v = await import('./vault.mjs')
    if (a === 'lock') {
      const fresh = !existsSync(v.vaultPath()), pass = await v.passphrase(env, fresh ? 'New passphrase, 12 characters or more: ' : 'Vault passphrase: ')
      if (fresh && !env.INKGENTIC_PASSPHRASE_FILE && (await v.ask('The same again: ')) !== pass) throw new Plain('The two passphrases differ. Nothing was changed.')
      return console.log(`Locked in ${v.vaultPath()}: ${v.lockEnv('.env', pass, env).join(', ')}.\nThey are no longer in .env. Without the passphrase nobody can open the vault, us included.`)
    }
    if (a === 'show') { if (!existsSync(v.vaultPath())) throw new Plain('There is no vault yet.'); return console.log(Object.keys(v.openVault(await v.passphrase(env), env)).join('\n')) }
    throw new Plain('Use: vault lock, or vault show')
  }
  if (cmd === 'new-key') {
    const { vaultPath } = await import('./vault.mjs')
    if (env.INKGENTIC_KEY || env.INKGENTIC_QUANTUM || existsSync(vaultPath())) throw new Plain('There are already agent keys here. Remove them yourself first if you want new ones.')
    const key = generatePrivateKey(), quantum = `${toHex(newId()).slice(2)}:${toHex(newMaster()).slice(2)}`, had = existsSync('.env')
    appendFileSync('.env', `${had ? '\n' : ''}INKGENTIC_KEY=${key}\nINKGENTIC_QUANTUM=${quantum}\n`, { mode: 0o600 })
    if (!had) chmodSync('.env', 0o600)
    const ring = createKeyring(quantum, env.INKGENTIC_STATE || undefined, { fresh: true })
    return console.log(`Agent address: ${privateKeyToAccount(key).address}\n\nGive the owner this line. It is public:\n${toCard(privateKeyToAccount(key).address, await ring.key())}\n\nBoth keys are in .env and nowhere else. To encrypt them: node agent/cli.mjs vault lock\nSend the address a little ETH on Ink for network fees.`)
  }
  if (cmd === 'desk') { if (!o.practice) await unlock().catch((e) => { console.error(`${explain(e)} The desk opens without the agent's keys.`) }); return (await import('./desk.mjs')).openDesk({ port: Number(o.port ?? 4180) }) }

  if (!/^practice/.test(env.INKGENTIC_PEN ?? '') && !['ink', 'report', 'agents', 'agent', 'jobs', 'job', 'purse', 'services', 'check-agent', 'check-proof', 'read-invoice'].includes(cmd)) await unlock()
  if (cmd === 'card') {
    if (!env.INKGENTIC_KEY || !env.INKGENTIC_QUANTUM) throw new Plain('There are no agent keys here. Make them with new-key.')
    const k = env.INKGENTIC_KEY
    return console.log(toCard(privateKeyToAccount(k.startsWith('0x') ? k : `0x${k}`).address, await createKeyring(env.INKGENTIC_QUANTUM, env.INKGENTIC_STATE || undefined).key()))
  }
  if (isOffice(cmd)) return office(cmd, [a, b, ...more], o, print)
  if (cmd === 'mcp') return (await import('./mcp.mjs')).serve()
  if (!['status', 'ledger', 'check', 'buy', 'sell', 'run'].includes(cmd) || (['check', 'run'].includes(cmd) && !a) || (['buy', 'sell'].includes(cmd) && !(a && b))) throw new Plain(HELP)
  const agent = connect(), slippagePct = o.slippage ? Number(o.slippage) : 3
  if (cmd === 'status') return print(await agent.status())
  if (cmd === 'ledger') return print(await agent.ledger())
  if (cmd === 'check') return print(await agent.check(a, b))
  if (cmd === 'buy' || cmd === 'sell') return print(await agent.trade(cmd, { coin: a, amount: b, reason: o.reason, privateNote: o.private, slippagePct, dryRun: !o.send }))
  const { readPlan, runner } = await import('./plan.mjs'), plan = readPlan(readJson(a))
  const propose = plan.kind === 'ai' ? (await import('./ai.mjs')).aiTrader() : undefined
  console.log(!o.send ? 'Dry run. Add --send to trade.' : agent.practice ? 'Trading with pretend money.' : 'Trading with real money.')
  const record = env.INKGENTIC_KEY && !agent.practice ? (await import('./office.mjs')).office().keep : undefined
  const { round } = runner(agent, plan, { mode: o.send ? 'send' : 'rehearse', propose, record, log: (t) => console.log(`${new Date().toISOString().slice(11, 19)}  ${t}`) })
  for (;;) {
    await round().catch((e) => console.log(explain(e)))
    if (o.once) return
    await new Promise((r) => setTimeout(r, 60_000))
  }
}
main().catch((e) => { console.error(explain(e)); process.exitCode = 1 })
