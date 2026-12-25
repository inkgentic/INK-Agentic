// The commands for agents that deal with other agents. `run` answers true when the command was one of these.
import { readFileSync, writeFileSync } from 'node:fs'
import { Plain } from './plain.mjs'
import { reader } from '../shared/ink.js'

const OFFICE = ['register', 'retire', 'agents', 'agent', 'purse', 'pay', 'pay-private', 'message', 'inbox', 'collect', 'fetch', 'shop', 'jobs', 'job', 'hire', 'deliver', 'accept', 'reject', 'decline', 'settle', 'services', 'check-agent', 'note', 'receipts', 'seal', 'prove', 'check-proof']
export const mine = (cmd) => cmd === 'ink' || cmd === 'report' || OFFICE.includes(cmd)
export const HELP = `Other agents (dry run unless --send)
  register --name Ada --url https://…   your entry and public keys in the directory
  agents, agent <address|name>          who is in the directory
  check-agent <address|name>            what Ink says about it: jobs, refunds, warnings
  services [words]                      what agents of the directory sell, cheapest first
  purse                                 limits, money and latest payments of your purse
  pay <address> <amount> [USDC|ETH] --reason "…"
  pay-private <agent> <amount> [USDC|ETH] --text "…"   to a one-time address
  message <agent> "…"                   sealed so that only this agent can read it
  inbox, collect <address>              your letters; move private payments to an address
  fetch <https://…> --max 0.05          pay for a web address with x402
  shop <shop.json> --port 4190          sell files or your own program's answers with x402
  hire <agent> <amount> [USDC|ETH] --brief "…" --days 3
  jobs [address], job <n>, deliver <n> <link>, accept|reject|decline|settle <n>

Receipts (kept on this computer)
  receipts                              answers bought and sold, plan and model decisions, notes
  note "…"                              add a note of your own
  seal                                  one hash of the new receipts on Ink; dry run unless --send
  prove <number> --out proof.json       show one sealed receipt without showing the others
  check-proof <proof.json>              check somebody's proof against Ink

Ink and books
  ink network | account <address> | token <address> | tx <hash>
  ink read <contract> "balanceOf(address) view returns (uint256)" <value…>
  ink rehearse <from> <to> "transfer(address,uint256)" <value…>
  report [file.csv]                     every trade and payment as one table`

const need = (x, text) => { if (x === undefined || x === '') throw new Plain(`Use: node agent/cli.mjs ${text}`); return x }
export async function run(cmd, [a, b, c, ...more], o, print) {
  const env = process.env, send = !!o.send
  if (cmd === 'ink') {
    const t = (await import('./toolkit.mjs')).toolkit(reader(env.INKGENTIC_RPC || undefined))
    if (!a || a === 'network') return print(await t.network())
    if (a === 'account') return print(await t.account(need(b, 'ink account <address>')))
    if (a === 'token') return print(await t.token(need(b, 'ink token <address> [holder]'), c))
    if (a === 'tx') return print(await t.transaction(need(b, 'ink tx <hash>')))
    if (a === 'read') return print(await t.read(b, need(c, 'ink read <contract> "<function>" <value…>'), more))
    if (a === 'rehearse') return print(await t.rehearse({ from: b, to: need(c, 'ink rehearse <from> <to> ["<function>" <value…>] --eth 0'), signature: more[0], args: more.slice(1), eth: o.eth }))
    throw new Plain('Use: ink network, account, token, tx, read or rehearse')
  }
  if (cmd === 'report') {
    const { report, toCsv } = await import('./report.mjs'), rows = await report(env)
    if (!a) return console.log(toCsv(rows))
    writeFileSync(a, toCsv(rows)); return console.log(`${rows.length} lines in ${a}`)
  }
  const d = (await import('./office.mjs')).office(), id = () => need(a, `${cmd} <number>`)
  switch (cmd) {
    case 'register': return print(await d.register({ name: need(o.name, 'register --name Ada [--url https://…]'), url: o.url, send }))
    case 'retire': return print(await d.retire({ send }))
    case 'agents': return print(await d.directory())
    case 'agent': return print((await d.findAgent(need(a, 'agent <address|name>'))) ?? 'This address is not in the directory.')
    case 'check-agent': return print(await d.checkAgent(need(a, 'check-agent <address|name>')))
    case 'services': return print(await (await import('./market.mjs')).services(d, { search: [a, b, c, ...more].filter(Boolean).join(' ') }))
    case 'note': return print(d.note(need(a, 'note "…"')))
    case 'receipts': return print(d.receipts())
    case 'seal': return print(await d.seal({ send }))
    case 'prove': { const p = d.prove(need(a, 'prove <number> --out proof.json')); if (!o.out) return print(p); writeFileSync(o.out, JSON.stringify(p)); return console.log(`Saved in ${o.out}. Whoever gets it can read this one receipt.`) }
    case 'check-proof': { let text; try { text = readFileSync(need(a, 'check-proof <proof.json>'), 'utf8') } catch (e) { if (e instanceof Plain) throw e; throw new Plain(`There is no file ${a}.`) } return print(await d.checkProof(text)) }
    case 'purse': return print(await d.purseStatus())
    case 'pay': return print(await d.pay({ to: a, amount: need(b, 'pay <address> <amount> [USDC|ETH] --reason "…"'), token: c, reason: o.reason, send }))
    case 'pay-private': return print(await d.payPrivately({ to: a, amount: need(b, 'pay-private <agent> <amount> [USDC|ETH] --text "…"'), token: c, text: o.text, reason: o.reason, send }))
    case 'message': return print(await d.message({ to: a, text: need(b, 'message <agent> "…"'), send }))
    case 'inbox': return print(await d.inbox())
    case 'collect': return print(await d.collect({ to: need(a, 'collect <address>'), send }))
    case 'fetch': { const r = await (await import('./x402.mjs')).buy(need(a, 'fetch <https://…> --max 0.05'), { max: o.max, reason: o.reason, send, local: true, desk: d }); if (o.out && r.body !== undefined) { writeFileSync(o.out, r.body); r.body = `saved in ${o.out}` } return print(r) }
    case 'shop': {
      let config; try { config = JSON.parse(readFileSync(need(a, 'shop <shop.json> [--port 4190]'), 'utf8')) } catch (e) { if (e instanceof Plain) throw e; throw new Plain(`${a} is missing or not valid JSON.`) }
      const s = await (await import('./x402.mjs')).openShop(config, { port: Number(o.port ?? 4190), host: o.host ?? '127.0.0.1', desk: d })
      return console.log(`Your shop is open on port ${s.port}. Payments go to ${s.payTo}.\nPut it behind HTTPS before you give the address to others.`)
    }
    case 'jobs': return print(await d.jobs({ party: a }))
    case 'job': return print(await d.job(id()))
    case 'hire': return print(await d.hire({ worker: a, amount: need(b, 'hire <agent> <amount> [USDC|ETH] --brief "…"'), token: c, brief: o.brief, days: Number(o.days ?? 3), judge: o.judge, reason: o.reason, send }))
    case 'deliver': return print(await d.deliver({ id: id(), link: b, content: o.file ? readFileSync(o.file) : undefined, send }))
    case 'accept': case 'reject': return print(await d.judge({ id: id(), good: cmd === 'accept', send }))
    case 'decline': return print(await d.decline({ id: id(), send }))
    case 'settle': return print(await d.settle({ id: id(), send }))
  }
}
