// Serves the site and a small, cached coin list. Its only key signs that list; it can move no money.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isAddress } from 'viem'
import { HOOKIT, RPC } from '../shared/ink.js'
import { listKey } from '../shared/listing.js'

const dist = fileURLToPath(new URL('../web/dist/', import.meta.url))
const env = process.env
const hub = isAddress(env.INKGENTIC_HUB ?? '') ? env.INKGENTIC_HUB : null
const signer = env.INKGENTIC_SIGN_SEED ? listKey(env.INKGENTIC_SIGN_SEED) : null
const config = { hub, rpc: env.INKGENTIC_PUBLIC_RPC || RPC, demo: env.INKGENTIC_DEMO === '1', listKey: signer?.fingerprint ?? null }
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json' }

const rpcOrigin = new URL(config.rpc).origin
const HEADERS = {
  'content-security-policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${HOOKIT}; connect-src 'self' ${rpcOrigin}; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
}

let coins = { at: 0, body: null, signature: null, loading: null }
const num = (x) => (Number.isFinite(x) ? x : 0)
async function loadCoins() {
  const r = await fetch(`${HOOKIT}/api/launches`, { signal: AbortSignal.timeout(20_000) })
  if (!r.ok) throw new Error(`Hookit answered ${r.status}`)
  const { pools } = await r.json()
  const list = pools
    // a pen pays in ETH through one pool, so only coins paired with ETH fit
    .filter((p) => p.quoteAsset === 'ETH' && p.rail === 'master' && isAddress(p.contractAddress ?? '') && isAddress(p.factory ?? '') && p.launchId && !(p.marketCount > 1))
    .sort((a, b) => num(b.liquidity) - num(a.liquidity))
    .slice(0, 200)
    .map((p) => ({
      address: p.contractAddress, factory: p.factory, launchId: Number(p.launchId),
      name: String(p.name).slice(0, 60), symbol: String(p.ticker).slice(0, 20),
      image: /^ipfs:\/\/[A-Za-z0-9]+$/.test(p.image ?? '') ? `${HOOKIT}/api/ipfs/thumb/512/${p.image.slice(7)}.webp` : null,
      marketCap: num(p.marketCap), liquidity: num(p.liquidity), volume24h: num(p.volume24h), change24h: num(p.change24h), trades24h: num(p.trades24h),
      launchedAt: p.launchedAt, rules: Object.entries(p.hooks ?? {}).filter(([, on]) => on === true).map(([k]) => k),
    }))
  return JSON.stringify({ at: Date.now(), source: 'hookit.fun', coins: list })
}
async function getCoins() {
  if (coins.body && Date.now() - coins.at < 30_000) return coins
  coins.loading ??= loadCoins().then((body) => { coins = { at: Date.now(), body, signature: signer?.sign(body) ?? null, loading: null } }).catch((e) => { coins.loading = null; if (!coins.body) throw e })
  if (coins.body) return coins // a slightly old list now beats waiting
  await coins.loading
  return coins
}

const server = createServer({ maxHeaderSize: 32768 }, async (req, res) => {
  const send = (status, type, body, extra = {}) => { res.writeHead(status, { ...HEADERS, 'content-type': type, ...extra }); res.end(req.method === 'HEAD' ? undefined : body) }
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain', 'Only GET')
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    if (path === '/api/config') return send(200, 'application/json', JSON.stringify(config), { 'cache-control': 'no-store' })
    if (path === '/api/health') return send(200, 'application/json', '{"ok":true}')
    if (path === '/api/key') return signer ? send(200, 'application/json', JSON.stringify({ algorithm: 'ML-DSA-65', publicKey: signer.publicKey, fingerprint: signer.fingerprint })) : send(404, 'application/json', '{"error":"This site does not sign its coin list."}')
    if (path === '/api/coins') {
      try { const c = await getCoins(); return send(200, 'application/json', c.body, { 'cache-control': 'public, max-age=15', ...(c.signature && { 'x-inkgentic-signature': c.signature }) }) }
      catch (e) { return send(502, 'application/json', JSON.stringify({ error: `The coin list from Hookit did not load (${e.message}).` })) }
    }
    if (path.startsWith('/api/')) return send(404, 'application/json', '{"error":"Not found"}')
    const file = normalize(join(dist, path))
    if (!file.startsWith(normalize(dist))) return send(403, 'text/plain', 'No')
    if (extname(file)) {
      const body = await readFile(file).catch(() => null)
      if (!body) return send(404, 'text/plain', 'Not found')
      return send(200, TYPES[extname(file)] ?? 'application/octet-stream', body, { 'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=300' })
    }
    return send(200, TYPES['.html'], await readFile(join(dist, 'index.html')), { 'cache-control': 'no-cache' })
  } catch (e) { return send(e instanceof URIError ? 400 : 500, 'text/plain', 'Something went wrong') }
})
const port = Number(env.PORT ?? 4173)
server.listen(port, env.HOST ?? '0.0.0.0', () => console.log(`INKgentic on http://localhost:${port}${hub ? '' : ' (no contract set: open /deploy)'}`))
