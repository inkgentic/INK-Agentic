// Serves the site, a public read-only API and a read-only MCP server. Its only key signs the coin list; it can move no money.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isAddress } from 'viem'
import { HOOKIT, HUB, RPC, RPC2, reader } from '../shared/ink.js'
import { AGENTS, present, readDirectory, readJobs, readPurse } from '../shared/agents.js'
import { background } from '../shared/background.js'
import { checkInvoice } from '../shared/invoice.js'
import { checkProof } from '../shared/receipts.js'
import { fetchCandles, fetchCoins } from '../shared/hookit.js'
import { racePlans, summary, testPlan } from '../shared/testplan.js'
import { VERSION } from '../shared/version.js'
import { Plain, checkCoin, explain, pickCoins } from '../agent/core.mjs'
import { board } from './board.mjs'
import { answer } from './mcp.mjs'
import { llms, openapi } from './openapi.mjs'
import { listKey } from '../shared/listing.js'

const dist = fileURLToPath(new URL('../web/dist/', import.meta.url))
const env = process.env
// left out: the contract on Ink; empty: none, so that /deploy can create one
const hubAddress = env.INKGENTIC_HUB ?? HUB, hub = isAddress(hubAddress) ? hubAddress : null
const signer = env.INKGENTIC_SIGN_SEED ? listKey(env.INKGENTIC_SIGN_SEED) : null
const config = { hub, rpc: env.INKGENTIC_PUBLIC_RPC || RPC, demo: env.INKGENTIC_DEMO === '1', listKey: signer?.fingerprint ?? null }
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json' }

const rpcOrigin = [config.rpc, ...(config.rpc === RPC ? [RPC2] : [])].map((x) => new URL(x).origin).join(' ')
const HEADERS = {
  'content-security-policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${HOOKIT}; connect-src 'self' ${rpcOrigin}; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
}

let coins = { at: 0, body: null, signature: null, loading: null }
const loadCoins = async () => JSON.stringify({ at: Date.now(), source: 'hookit.fun', coins: await fetchCoins() })
async function getCoins() {
  if (coins.body && Date.now() - coins.at < 30_000) return coins
  coins.loading ??= loadCoins().then((body) => { coins = { at: Date.now(), body, signature: signer?.sign(body) ?? null, loading: null } }).catch((e) => { coins.loading = null; if (!coins.body) throw e })
  if (coins.body) return coins // a slightly old list now beats waiting
  await coins.loading
  return coins
}

const client = reader(config.rpc), pens = hub ? board(client, hub) : null
/** Answers that cost a request elsewhere are kept for a while, and the same question is asked once at a time. */
const kept = new Map()
function keep(name, ms, run) {
  const old = kept.get(name)
  if (old && Date.now() - old.at < ms) return old.answer
  const entry = { at: Date.now(), answer: run() }
  entry.answer.catch(() => kept.get(name) === entry && kept.delete(name))
  kept.set(name, entry)
  if (kept.size > 500) kept.delete(kept.keys().next().value)
  return entry.answer
}
const candles = (token, hours) => keep(`candles ${token.toLowerCase()}`, 60_000, () => fetchCandles(token, 2000)).then((l) => l.slice(-hours))
const pick = async (which) => (await pickCoins([which], JSON.parse((await getCoins()).body).coins))[0]
class Gone extends Error { constructor(status, text) { super(text); this.status = status } }
const office = async (name) => { if (!(await keep('agents', 60_000, () => present(client)))[name].ok) throw new Gone(503, `The ${name} contract is not on Ink yet.`); return AGENTS[name] }
const api = {
  coins: async () => JSON.parse((await getCoins()).body),
  check: async (which, eth) => { const c = await pick(which); return keep(`check ${c.address} ${eth}`, 10_000, () => checkCoin(client, { ...c, coin: c.address }, eth)) },
  test: async (plan, days, eth) => summary(await testPlan({ client, plan, days, eth, find: pick, prices: candles })),
  board: () => { if (!pens) throw new Gone(503, 'The INKgentic contract is not on Ink yet, so there are no pens.'); return pens },
  client,
  directory: async (skip, take) => { await office('directory'); return keep(`directory ${skip} ${take}`, 15_000, () => readDirectory(client, skip, take)) },
  jobs: async (party) => { await office('jobs'); return { jobs: await keep(`jobs ${party ?? ''}`.toLowerCase(), 15_000, () => readJobs(client, { party })) } },
  purse: (address) => keep(`purse ${address.toLowerCase()}`, 15_000, () => readPurse(client, address, 50).then((p) => p.show, () => { throw new Gone(404, 'There is no purse at this address.') })),
  background: (address) => keep(`background ${address.toLowerCase()}`, 60_000, () => background(client, address)),
  proof: (json) => checkProof(client, json).catch((e) => { throw new Plain(e.message) }),
  invoice: (json, tx) => checkInvoice(client, json, { tx }).catch((e) => { throw new Plain(e.message) }),
  race: async (which, days, buyEth) => { const c = await pick(which); return keep(`race ${c.address} ${days} ${buyEth}`, 300_000, () => racePlans({ client, coin: c.address, days, buyEth, find: async () => c, prices: candles })) },
  status: () => keep('status', 15_000, async () => {
    const [block, list, agents, code] = await Promise.all([client.getBlock().catch(() => null), getCoins().catch(() => null), keep('agents', 60_000, () => present(client)).catch(() => null), hub ? client.getCode({ address: hub }).catch(() => null) : null])
    const age = block && Math.floor(Date.now() / 1000) - Number(block.timestamp)
    return { version: VERSION, ink: { ok: !!block && (config.demo || age < 120), block: block && Number(block.number), secondsOld: age }, hookit: { ok: !!list && Date.now() - list.at < 300_000, listSecondsOld: list && Math.floor((Date.now() - list.at) / 1000) }, contract: { address: hub, ok: hub ? !!code : null }, agents }
  }),
}

// a small allowance per visitor, so that one of them cannot use up the site's reads
const seen = new Map()
function wait(req, cost) {
  const trust = env.INKGENTIC_TRUST_PROXY, there = req.socket.remoteAddress
  // 1: the last address the proxy wrote in X-Forwarded-For. x-real-ip: the header Railway sets.
  const from = (trust === '1' ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim() : trust === 'x-real-ip' ? String(req.headers['x-real-ip'] ?? '').trim() : '') || there
  const now = Date.now() / 1000, v = seen.get(from) ?? { left: 60, at: now }
  v.left = Math.min(60, v.left + (now - v.at)); v.at = now
  if (seen.size > 10_000) for (const [k, x] of seen) if (now - x.at > 60) seen.delete(k)
  seen.set(from, v)
  if (v.left < cost) return Math.ceil(cost - v.left)
  v.left -= cost
  return 0
}
async function readBody(req, most = 200_000) {
  if (Number(req.headers['content-length']) > most) throw new Gone(413, 'Too large')
  const parts = []; let size = 0
  for await (const p of req) { size += p.length; if (size > most) throw new Gone(413, 'Too large'); parts.push(p) }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')) } catch { throw new Gone(400, 'Not JSON') }
}
async function route(path, query, req) {
  const slow = (cost) => { const s = wait(req, cost); if (s) throw Object.assign(new Gone(429, `Too many requests. Try again in ${s} seconds.`), { after: s }) }
  const whole = (name, or, lo, hi) => { const n = Number(query.get(name) ?? or); if (!Number.isInteger(n) || n < lo || n > hi) throw new Gone(400, `${name} must be a whole number from ${lo} to ${hi}.`); return n }
  const m = /^\/api\/(candles|agents|pens|purses|background)\/(0x[0-9a-fA-F]{40})$/.exec(path)
  if (m?.[1] === 'candles') { slow(1); return { token: m[2], interval: '1h', candles: await candles(m[2], whole('hours', 720, 1, 2000)) } }
  if (m?.[1] === 'agents') { slow(1); return api.board().agent(m[2]) }
  if (m?.[1] === 'pens') { slow(2); const p = await api.board().pen(m[2]); if (!p) throw new Gone(404, 'There is no pen at this address.'); return p }
  if (m?.[1] === 'purses') { slow(2); return api.purse(m[2]) }
  if (m?.[1] === 'background') { slow(3); return api.background(m[2]) }
  switch (path) {
    case '/api/directory': slow(1); return api.directory(whole('skip', 0, 0, 1e6), whole('take', 50, 1, 100))
    case '/api/jobs': { slow(1); const who = query.get('address'); if (who && !isAddress(who)) throw new Gone(400, 'address must be an address on Ink.'); return api.jobs(who ?? undefined) }
    case '/api/status': return api.status()
    case '/api/agents': slow(1); return api.board().agents()
    case '/api/pens': slow(1); return api.board().pens(whole('skip', 0, 0, 1e6), whole('take', 50, 1, 100))
    case '/api/stats': slow(1); return api.board().stats()
    case '/api/compare': { slow(5); if (!query.get('coin')) throw new Gone(400, 'Say which coin: /api/compare?coin=HKT'); const eth = Number(query.get('eth') ?? 0.01); return api.race(query.get('coin'), whole('days', 30, 8, 80), eth) }
    case '/api/check': slow(3); if (!query.get('coin')) throw new Gone(400, 'Say which coin: /api/check?coin=HKT'); return api.check(query.get('coin'), query.get('eth') ?? '0.01')
  }
  return null
}

const server = createServer({ maxHeaderSize: 32768, requestTimeout: 30_000 }, async (req, res) => {
  const send = (status, type, body, extra = {}) => { if (res.headersSent) return res.end(); res.writeHead(status, { ...HEADERS, 'content-type': type, ...extra }); res.end(req.method === 'HEAD' ? undefined : body) }
  const open = { 'access-control-allow-origin': '*' }
  try {
    const url = new URL(req.url, 'http://x'), path = decodeURIComponent(url.pathname)
    if (path === '/mcp') {
      for (const [k, v] of Object.entries({ ...open, 'access-control-allow-headers': 'content-type, accept, mcp-protocol-version, mcp-session-id', 'access-control-allow-methods': 'POST, OPTIONS' })) res.setHeader(k, v)
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end() }
      if (req.method !== 'POST') return send(405, 'text/plain; charset=utf-8', 'This is an MCP server. Connect to it with an MCP client (Streamable HTTP).', { allow: 'POST' })
      const s = wait(req, 3)
      if (s) return send(429, 'application/json', '{"error":"Too many requests"}', { 'retry-after': String(s) })
      const body = await readBody(req)
      if (Array.isArray(body)) throw new Gone(400, 'Send one message at a time') // a batch would get around the allowance
      return await answer(req, res, body, api)
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain', 'Only GET')
    if (path === '/api/config') return send(200, 'application/json', JSON.stringify(config), { 'cache-control': 'no-store' })
    if (path === '/api/health') return send(200, 'application/json', '{"ok":true}')
    if (path === '/openapi.json') return send(200, 'application/json', JSON.stringify(openapi, null, 1), open)
    if (path === '/llms.txt') return send(200, TYPES['.txt'], llms)
    if (path === '/api/key') return signer ? send(200, 'application/json', JSON.stringify({ algorithm: 'ML-DSA-65', publicKey: signer.publicKey, fingerprint: signer.fingerprint }), open) : send(404, 'application/json', '{"error":"This site does not sign its coin list."}')
    if (path === '/api/coins') {
      try { const c = await getCoins(); return send(200, 'application/json', c.body, { ...open, 'access-control-expose-headers': 'x-inkgentic-signature', 'cache-control': 'public, max-age=15', ...(c.signature && { 'x-inkgentic-signature': c.signature }) }) }
      catch (e) { return send(502, 'application/json', JSON.stringify({ error: `The coin list from Hookit did not load (${e.message}).` })) }
    }
    if (path.startsWith('/api/')) {
      const found = await route(path, url.searchParams, req)
      const text = found && JSON.stringify(found)
      return found ? send(200, 'application/json', text, { ...open, 'cache-control': 'public, max-age=10', ...(signer && { 'access-control-expose-headers': 'x-inkgentic-signature', 'x-inkgentic-signature': signer.signAnswer(req.url, text) }) }) : send(404, 'application/json', '{"error":"Not found"}')
    }
    const file = normalize(join(dist, path))
    if (!file.startsWith(normalize(dist))) return send(403, 'text/plain', 'No')
    if (extname(file) && file !== normalize(join(dist, 'desk.html'))) {
      const body = await readFile(file).catch(() => null)
      if (!body) return send(404, 'text/plain', 'Not found')
      return send(200, TYPES[extname(file)] ?? 'application/octet-stream', body, { 'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=300' })
    }
    return send(200, TYPES['.html'], await readFile(join(dist, 'index.html')), { 'cache-control': 'no-cache' })
  } catch (e) {
    if (e instanceof Gone) return send(e.status, 'application/json', JSON.stringify({ error: e.message }), { ...open, ...(e.after && { 'retry-after': String(e.after) }), ...(e.status === 413 && { connection: 'close' }) })
    if (e instanceof URIError) return send(400, 'text/plain', 'Something is wrong with this address')
    if (/^\/(api|mcp)/.test(req.url)) return send(e instanceof Plain ? 400 : 502, 'application/json', JSON.stringify({ error: explain(e) }), open)
    return send(500, 'text/plain', 'Something went wrong')
  }
})
const port = Number(env.PORT ?? 4173)
server.listen(port, env.HOST ?? '0.0.0.0', () => console.log(`INKgentic on http://localhost:${port}${hub ? '' : ' (no contract set: open /deploy)'}`))
