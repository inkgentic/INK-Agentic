// What an agent can do with a pen. The key is read from the environment, signs here and is never sent or printed.
import { createWalletClient, erc20Abi, formatEther, formatUnits, http, isAddress, parseEther, parseUnits, toHex, zeroAddress } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { existsSync } from 'node:fs'
import { createKeyring } from './keyring.mjs'
import { MAX_PRIVATE, hasKey, readStored, seal, tradeDigest } from '../shared/quantum.js'
import { HOOKIT, RPC, deadline, ink, less, penAbi, plainError, quote, readLines, readPen, reader, roomy, roundTrip, withoutWriterKey } from '../shared/ink.js'

if (existsSync('.env')) process.loadEnvFile('.env')
export class Plain extends Error {}

export function connect(env = process.env) {
  const pen = env.INKGENTIC_PEN, key = env.INKGENTIC_KEY, rpc = env.INKGENTIC_RPC || RPC
  if (!isAddress(pen ?? '')) throw new Plain('Set INKGENTIC_PEN to the address of your pen.')
  const client = reader(rpc)
  const account = key ? privateKeyToAccount(key.startsWith('0x') ? key : `0x${key}`) : null
  const keyring = env.INKGENTIC_QUANTUM ? createKeyring(env.INKGENTIC_QUANTUM, env.INKGENTIC_STATE) : null
  const wallet = account && createWalletClient({ account, chain: ink, transport: http(rpc) })

  async function coinsOf(snap) {
    const meta = await Promise.all(snap.coins.map(async (c) => {
      const read = (functionName) => client.readContract({ address: c.coin, abi: erc20Abi, functionName })
      const [symbol, decimals] = await Promise.all([read('symbol'), read('decimals')])
      return { ...c, symbol, decimals }
    }))
    return meta
  }
  async function find(which) {
    const snap = await readPen(client, pen), list = await coinsOf(snap)
    const hits = list.filter((c) => c.coin.toLowerCase() === which.toLowerCase() || c.symbol.toLowerCase() === which.toLowerCase())
    if (hits.length > 1) throw new Plain(`Two coins on this pen are called ${which}. Use the address.`)
    if (!hits.length) throw new Plain(`${which} is not on this pen. It has: ${list.map((c) => c.symbol).join(', ') || 'no coins'}.`)
    return { snap, coin: hits[0] }
  }

  async function status() {
    const s = await readPen(client, pen), list = await coinsOf(s)
    const holdings = await Promise.all(list.map(async (c) => {
      const worth = c.held > 0n ? await quote(client, { ...c, side: 'sell', amount: c.held, hint: pen }).catch(() => null) : 0n
      return {
        symbol: c.symbol, address: c.coin, canBuy: c.listed, held: formatUnits(c.held, c.decimals), paidEth: formatEther(c.cost),
        sellsNowForEth: worth === null ? null : formatEther(worth),
        resultPct: worth !== null && c.cost > 0n ? Number(((worth - c.cost) * 10_000n) / c.cost) / 100 : null,
      }
    }))
    return {
      pen, name: s.name, owner: s.owner, writer: s.writer, youAreTheWriter: account ? account.address === s.writer : null,
      stopped: s.capped, expires: new Date(Number(s.limits.expiry) * 1000).toISOString(),
      ethInPen: formatEther(s.ethBalance), mostPerBuyEth: formatEther(s.limits.perBuy), leftTodayEth: formatEther(s.leftToday),
      buyingStopsAtLossEth: formatEther(s.limits.maxLoss), lowestSalePctOfCost: 100 - s.limits.maxSaleLossBps / 100,
      quantum: {
        everyTradeNeedsQuantumSignature: hasKey(s.writerKey), yourKeyFits: hasKey(s.writerKey) ? keyring?.fits(s.writerKey) ?? false : null,
        signaturesLeft: hasKey(s.writerKey) ? 1024 - Math.max(Number(s.writerKey.next), keyring?.fits(s.writerKey) ? keyring.next() : 0) : null,
        ownerNeedsRecoveryCode: hasKey(s.ownerKey), canSealNotes: s.readerKeyAt !== zeroAddress,
      },
      bookedResultEth: formatEther(s.booked), trades: Number(s.lineCount), holdings,
    }
  }

  async function ledger(take = 20) {
    const s = await readPen(client, pen), list = await coinsOf(s), rows = await readLines(client, pen, 0, take)
    return rows.map((r) => {
      const c = list.find((x) => x.coin === r.coin)
      return { at: new Date(r.at * 1000).toISOString(), did: ['bought', 'sold', 'owner sold'][r.kind], symbol: c.symbol, coins: formatUnits(r.coinAmount, c.decimals), eth: formatEther(r.ethAmount), resultEth: formatEther(r.result), reason: r.note, quantumSigned: r.quantum, hasSealedNote: r.sealedNote !== zeroAddress }
    })
  }

  async function check(which, ethAmount = '0.01') {
    const { coin } = await find(which), amount = parseEther(ethAmount)
    const [trip, market] = await Promise.all([
      roundTrip(client, coin, amount),
      fetch(`${HOOKIT}/api/indexer/v1/tokens/${coin.coin}`, { signal: AbortSignal.timeout(10_000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ])
    return {
      symbol: coin.symbol, address: coin.coin, forEth: ethAmount, youGet: formatUnits(trip.coins, coin.decimals), sellingStraightBackPaysEth: formatEther(trip.ethBack),
      roundTripCostPct: Number(((1 - trip.kept) * 100).toFixed(2)),
      market: market && { priceEth: market.price, change1hPct: market.change1h, change6hPct: market.change6h, change24hPct: market.change24h, volume24hEth: formatEther(BigInt(market.volume24h ?? 0)), trades24h: market.trades24h, buys24h: market.buyCount24h, sells24h: market.sellCount24h },
    }
  }

  async function trade(side, { coin: which, amount: raw, reason, privateNote, slippagePct = 3, dryRun = true }) {
    if (!wallet) throw new Plain('Set INKGENTIC_KEY to the agent’s own key. Never use the owner’s key here.')
    if (!(slippagePct > 0 && slippagePct <= 20)) throw new Plain('Slippage must be above 0 and at most 20 percent.')
    const { snap, coin } = await find(which), locked = hasKey(snap.writerKey)
    if (locked && !keyring) throw new Plain('This pen wants a quantum signature on every trade. Set INKGENTIC_QUANTUM.')
    if (locked && !keyring.fits(snap.writerKey)) throw new Plain('This pen expects another quantum key. Ask the owner to set yours: run `card` and send them the line.')
    if (privateNote && snap.readerKeyAt === zeroAddress) throw new Plain('This pen has no key for sealed notes, so a private note cannot be sent.')
    if (privateNote && Buffer.byteLength(privateNote) > MAX_PRIVATE) throw new Plain(`A private note can have at most ${MAX_PRIVATE} bytes.`)
    const amount = side === 'buy' ? parseEther(raw) : /%$/.test(raw) ? (coin.held * BigInt(Math.round(Number(raw.slice(0, -1)) * 100))) / 10_000n : raw === 'all' ? coin.held : parseUnits(raw, coin.decimals)
    if (amount <= 0n) throw new Plain('There is nothing to trade.')
    const out = await quote(client, { ...coin, side, amount, hint: pen })
    const minOut = less(out, slippagePct)
    const note = reason ?? '', until = deadline()
    const sealedNote = privateNote ? seal(await readStored(client, snap.readerKeyAt), pen, privateNote) : '0x'
    const call = (quantumSig) => ({ account, address: pen, abi: penAbi, functionName: side, args: [coin.coin, amount, minOut, until, note, sealedNote, quantumSig] })
    // rehearse without the quantum key, so that asking never uses up a one-time signature
    await client.simulateContract({ ...call('0x'), stateOverride: locked ? withoutWriterKey(pen) : undefined })
    const show = (x, isEth) => (isEth ? `${formatEther(x)} ETH` : `${formatUnits(x, coin.decimals)} ${coin.symbol}`)
    const plan = { side, pay: show(amount, side === 'buy'), expect: show(out, side === 'sell'), atLeast: show(minOut, side === 'sell'), reason, quantumSigned: locked, sealedNote: !!privateNote }
    if (dryRun) return { ...plan, sent: false, note: 'Dry run. The contract would accept this trade now.' }
    const signature = locked ? toHex(await keyring.sign(Number(snap.writerKey.next), tradeDigest({ chainId: ink.id, pen, side, coin: coin.coin, amount, minOut, deadline: until, note, sealedNote }))) : '0x'
    const request = call(signature)
    const hash = await wallet.writeContract({ ...request, gas: roomy(await client.estimateContractGas(request)) })
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 60_000 })
    if (receipt.status !== 'success') throw new Plain(`The trade was refused on chain: ${hash}`)
    return { ...plan, sent: true, tx: hash }
  }

  return { client, pen, account, keyring, status, ledger, check, trade, find }
}

/** The coin list of an INKgentic site, accepted only with a valid ML-DSA-65 signature by the pinned key. */
export async function signedCoins(site, pin) {
  const { verifyList } = await import('../shared/listing.js')
  const get = (path) => fetch(new URL(path, site), { signal: AbortSignal.timeout(25_000) }).then(async (r) => { if (!r.ok) throw new Plain(`The site answered ${r.status}.`); return r })
  const list = await get('/api/coins'), body = await list.text(), signature = list.headers.get('x-inkgentic-signature')
  if (!signature) throw new Plain('This site does not sign its coin list.')
  const { publicKey, fingerprint } = await (await get('/api/key')).json()
  const real = verifyList({ body, signature, publicKey })
  if (!real || real !== fingerprint) throw new Plain('The signature on the coin list is wrong. Do not use this list.')
  if (pin && pin !== real) throw new Plain(`The list is signed by another key (${real}) than the one you pinned. Do not use it.`)
  return { signedBy: real, pinned: !!pin, ...JSON.parse(body) }
}

export const explain = (e) => (e instanceof Plain ? e.message : plainError(e))
