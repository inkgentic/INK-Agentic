// The desk: a control page on this computer only. It holds the plan, runs it, and asks before a trade if you want.
// Every request needs the token from the address that `desk` prints, so other pages and programs cannot use it.
import { createServer } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatEther, isAddress } from 'viem'
import { connect, explain, pickCoins } from './core.mjs'
import { listPractice, newPractice } from './practice.mjs'
import { readPlan, runner } from './plan.mjs'
import { Plain, home, writeWhole } from './plain.mjs'
import { fetchCandles, fetchCoins } from '../shared/hookit.js'
import { testPlan } from '../shared/testplan.js'
import { HOOKIT } from '../shared/ink.js'
import { VERSION } from '../shared/version.js'

const dist = fileURLToPath(new URL('../web/dist/', import.meta.url))
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff' }
const MODES = ['rehearse', 'ask', 'send']

export async function openDesk({ port = 4180, env = process.env, log = console.log, every = 60_000, token = randomBytes(24).toString('hex') } = {}) {
  if (!existsSync(join(dist, 'desk.html'))) throw new Plain('The desk page is not built yet. Run: npm run build')
  const file = join(home(env), 'desk.json'), saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  const real = isAddress(env.INKGENTIC_PEN ?? '') ? env.INKGENTIC_PEN : null
  const penList = () => [...(real ? [real] : []), ...listPractice(env).map((n) => `practice:${n}`)]
  const d = { pen: [saved.pen, env.INKGENTIC_PEN, ...penList()].find((p) => penList().includes(p)) ?? null, plan: saved.plan ?? null, running: null, notes: [], waiting: [] }
  const save = () => writeWhole(file, JSON.stringify({ pen: d.pen, plan: d.plan }))
  const agentOf = (pen) => connect({ ...env, INKGENTIC_PEN: pen })
  const note = (text) => { d.notes.unshift({ at: Date.now(), text }); d.notes.length = Math.min(d.notes.length, 200) }
  let coins = { at: 0, list: [] }, shown = { pen: null, at: 0, busy: null, data: null, error: null }
  const allCoins = async () => { if (Date.now() - coins.at > 60_000) coins = { at: Date.now(), list: await fetchCoins() }; return coins.list }
  const pen = () => d.pen ?? (() => { throw new Plain('Make a practice pen first.') })()

  /** Quotes take a moment, so the page gets the last answer while a new one is read. */
  async function look(now = false) {
    if (!d.pen) return
    if (shown.pen !== d.pen) shown = { pen: d.pen, at: 0, busy: null, data: null, error: null }
    const mine = shown
    if (!now && Date.now() - mine.at < 10_000) return
    mine.busy ??= (async () => {
      const a = agentOf(mine.pen)
      try { const [status, ledger, snap] = await Promise.all([a.status(), a.ledger(50), a.snapshot()]); Object.assign(mine, { data: { status, ledger, startEth: snap.startEth === undefined ? null : formatEther(snap.startEth) }, error: null }) } catch (e) { mine.error = explain(e) }
      mine.at = Date.now(); mine.busy = null
    })()
    if (now || !mine.data) await mine.busy
  }
  function stop(why = 'Stopped') { if (!d.running) return; clearTimeout(d.running.timer); d.running.over = true; d.running = null; d.waiting = []; note(why) }
  async function start(mode) {
    if (!MODES.includes(mode)) throw new Plain('Choose how the plan should run.')
    if (!d.plan) throw new Plain('Write a plan first.')
    stop('Stopped, to start again')
    const agent = agentOf(pen()), plan = readPlan(d.plan), me = { mode, pen: d.pen, since: Date.now(), over: false, timer: null, last: null, no: new Map() }
    const propose = plan.kind === 'ai' ? (await import('./ai.mjs')).aiTrader({ env }) : undefined
    const approve = async (t) => {
      if (Date.now() - (me.no.get(`${t.side} ${t.coin}`) ?? 0) < 3_600_000) return null
      if (!d.waiting.some((w) => w.side === t.side && w.coin === t.coin)) d.waiting.push({ id: randomBytes(8).toString('hex'), at: Date.now(), pen: me.pen, ...t })
      return false
    }
    const record = env.INKGENTIC_KEY && !agent.practice ? (await import('./office.mjs')).office(env).keep : undefined
    const { round } = runner(agent, plan, { mode, propose, approve, record, log: (t) => { if (!me.over) note(t) } })
    d.running = me
    note(`Started: ${{ rehearse: 'dry run, nothing is traded', ask: 'asks you before each trade', send: 'trades by itself' }[mode]}`)
    const loop = async () => {
      d.waiting = d.waiting.filter((w) => Date.now() - w.at < 600_000) // an old question no longer fits the price
      await round().catch((e) => { if (!me.over) note(explain(e)) })
      if (me.over) return
      me.last = Date.now(); look(true).catch(() => {}); me.timer = setTimeout(loop, every)
    }
    loop()
  }
  const text = (x, most = 100) => { if (typeof x !== 'string' || x.length > most) throw new Plain('Something in this form is missing or too long.'); return x.trim() }
  const DO = {
    async coins() { return (await allCoins()).map(({ address, symbol, name, image, liquidity }) => ({ address, symbol, name, image, liquidity })) },
    async practice(b) {
      const list = await pickCoins((b.coins ?? []).slice(0, 24).map((c) => text(c)), await allCoins()), name = text(b.name || 'main', 30)
      if (d.running?.pen === `practice:${name}`) stop()
      newPractice({ name, coins: list, eth: text(b.eth), perBuy: text(b.perBuy), perDay: text(b.perDay), maxLoss: text(b.maxLoss), replace: b.replace === true }, env)
      d.pen = `practice:${name}`; save(); shown.at = 0; note(`New practice pen "${name}" with ${b.eth} pretend ETH`)
    },
    async pen(b) { if (!penList().includes(b.pen)) throw new Plain('This pen is not set up on this computer.'); if (b.pen !== d.pen) { stop(); d.pen = b.pen; save() } },
    async plan(b) { readPlan(b.plan); d.plan = b.plan; save(); if (d.running) stop('Stopped, because the plan changed'); note('Plan saved') },
    async start(b) { if (b.mode === 'send' && pen() === real && b.realMoney !== true) throw new Plain('Confirm that the plan may trade real money.'); await start(b.mode) },
    async stop() { stop() },
    async answer(b) {
      const w = d.waiting.find((x) => x.id === b.id)
      d.waiting = d.waiting.filter((x) => x !== w)
      if (!w || Date.now() - w.at > 600_000) throw new Plain('This question is no longer open.')
      if (b.yes !== true) { d.running?.no.set(`${w.side} ${w.coin}`, Date.now()); return note(`You said no: ${w.side} ${w.symbol}. It will not ask for this again for an hour.`) }
      const done = await agentOf(w.pen).trade(w.side, { coin: w.coin, amount: w.amount, reason: w.reason, slippagePct: w.slippagePct, dryRun: false })
      note(`You said yes: ${w.side} ${w.symbol}, ${done.tx}`); await look(true)
    },
    async trade(b) {
      if (!['buy', 'sell'].includes(b.side)) throw new Plain('Choose buy or sell.')
      const send = b.send === true, done = await agentOf(pen()).trade(b.side, { coin: text(b.coin), amount: text(b.amount), reason: text(b.reason, 160), dryRun: !send })
      if (send) { note(`By hand: ${done.side} ${done.symbol}, ${done.tx}`); await look(true) }
      return done
    },
    async test(b) { return testPlan({ client: connect({ ...env, INKGENTIC_PEN: pen() }).client, plan: b.plan, days: Number(b.days), eth: Number(b.eth), prices: fetchCandles, find: async (w) => (await pickCoins([w], await allCoins()))[0] }) },
  }
  const csp = `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${HOOKIT}; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`
  const allowed = (req) => { const given = Buffer.from(String(req.headers['x-desk-token'] ?? '')), want = Buffer.from(token); return given.length === want.length && timingSafeEqual(given, want) }
  const server = createServer(async (req, res) => {
    const send = (status, type, body) => { res.writeHead(status, { 'content-type': type, 'content-security-policy': csp, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' }); res.end(body) }
    const json = (status, x) => send(status, 'application/json', JSON.stringify(x ?? {}))
    try {
      // another site can point its own name at 127.0.0.1; it cannot fake this header
      if (!['127.0.0.1', 'localhost'].includes(String(req.headers.host).split(':')[0])) return send(403, 'text/plain', 'No')
      const path = new URL(req.url, 'http://x').pathname
      if (path.startsWith('/api/')) {
        if (!allowed(req)) return json(403, { error: 'Open the desk with the address that the terminal shows.' })
        if (path === '/api/state' && req.method === 'GET') {
          await look()
          const { data, error } = shown.pen === d.pen ? shown : {}
          return json(200, { version: VERSION, pens: penList(), real, pen: d.pen, plan: d.plan, running: d.running && { mode: d.running.mode, since: d.running.since, last: d.running.last }, notes: d.notes.slice(0, 60), waiting: d.waiting, ...data, error: error ?? null })
        }
        const run = req.method === 'POST' && Object.hasOwn(DO, path.slice(5)) && DO[path.slice(5)]
        if (!run) return json(404, { error: 'Not found' })
        let raw = ''
        for await (const part of req) { raw += part; if (raw.length > 100_000) return json(413, { error: 'Too large' }) }
        try { return json(200, await run(raw ? JSON.parse(raw) : {})) } catch (e) { return json(400, { error: explain(e) }) }
      }
      const found = normalize(join(dist, path === '/' ? 'desk.html' : path))
      if (req.method !== 'GET' || !found.startsWith(normalize(dist)) || !TYPES[extname(found)]) return send(404, 'text/plain', 'Not found')
      return send(200, TYPES[extname(found)], await readFile(found))
    } catch { return send(500, 'text/plain', 'Something went wrong') }
  })
  await new Promise((ok, no) => { server.once('error', (e) => no(e.code === 'EADDRINUSE' ? new Plain(`Port ${port} is in use. Add --port with another number.`) : e)); server.listen(port, '127.0.0.1', ok) })
  const url = `http://127.0.0.1:${server.address().port}/#${token}`
  log(`The desk is open on this computer only:\n${url}\n\nPlans run while this window stays open. Ctrl+C closes the desk.`)
  return { url, token, close: () => { stop(); server.close(); server.closeAllConnections() } }
}
