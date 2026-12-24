// What we read from Hookit's public API, checked and trimmed. No key needed.
import { isAddress } from 'viem'
import { HOOKIT } from './ink.js'

const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0)
export class HookitError extends Error {}
async function get(path, base = HOOKIT) {
  for (let i = 0; ; i++) {
    const r = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(20_000) })
    if (r.ok) return r.json()
    const wait = Number(r.headers.get('retry-after') ?? 2)
    if (r.status !== 429 || i > 1 || wait > 10) throw new HookitError(`Hookit answered ${r.status}`)
    await new Promise((done) => setTimeout(done, wait * 1000))
  }
}

export async function fetchCoins(base) {
  const { pools } = await get('/api/launches', base)
  return pools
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
}

/** Hourly prices in ETH, oldest first. The last one is the hour still running. */
export async function fetchCandles(token, limit = 500, base) {
  if (!isAddress(token)) throw new HookitError('That is not a coin address.')
  const { candles } = await get(`/api/indexer/v1/tokens/${token}/candles?interval=1h&limit=${Math.min(2000, Math.max(1, Math.floor(limit)))}`, base)
  if (!Array.isArray(candles)) throw new HookitError('Hookit sent no prices for this coin.')
  return candles.map((c) => ({ t: num(c.t), o: num(c.o), h: num(c.h), l: num(c.l), c: num(c.c) })).filter((c) => c.t > 0 && c.o > 0 && c.c > 0)
}

export const fetchMarket = (token, base) => get(`/api/indexer/v1/tokens/${token}`, base)
