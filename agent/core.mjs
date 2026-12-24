// What an agent can do with a pen. The key is read from the environment, signs here and is never sent or printed.
// `connect` gives the same functions for a real pen on Ink and for a practice pen on this computer.
import { createWalletClient, erc20Abi, formatEther, formatUnits, http, isAddress, parseEther, parseUnits, toHex, zeroAddress } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { existsSync } from 'node:fs'
import { createKeyring } from './keyring.mjs'
import { openPractice } from './practice.mjs'
import { HookitError, fetchCoins, fetchMarket } from '../shared/hookit.js'
import { PlanError } from '../shared/strategy.js'
import { MAX_PRIVATE, hasKey, readStored, seal, tradeDigest } from '../shared/quantum.js'
import { RPC, deadline, ink, less, penAbi, plainError, quote, readLines, readPen, reader, roomy, roundTrip, withoutWriterKey } from '../shared/ink.js'
import { Plain } from './plain.mjs'

if (existsSync('.env')) process.loadEnvFile('.env')
export { Plain }

export function connect(env = process.env) {
  const pen = env.INKGENTIC_PEN ?? '', rpc = env.INKGENTIC_RPC || RPC, client = reader(rpc)
  if (/^practice(:|$)/.test(pen)) return agentWith(client, openPractice(client, pen.split(':')[1] || 'main', env))
  if (!isAddress(pen)) throw new Plain('Set INKGENTIC_PEN to the address of your pen, or to "practice" for pretend money.')
  return agentWith(client, realPen(client, rpc, pen, env))
}

/** A pen on Ink. */
function realPen(client, rpc, pen, env) {
  const key = env.INKGENTIC_KEY, account = key ? privateKeyToAccount(key.startsWith('0x') ? key : `0x${key}`) : null
  const keyring = env.INKGENTIC_QUANTUM ? createKeyring(env.INKGENTIC_QUANTUM, env.INKGENTIC_STATE || undefined) : null
  const wallet = account && createWalletClient({ account, chain: ink, transport: http(rpc) })
  return {
    pen, account, keyring, practice: false,
    snapshot: () => readPen(client, pen),
    lines: (take = 200) => readLines(client, pen, 0, take),
    gas: async () => (account ? client.getBalance({ address: account.address }) : null),
    async trade({ snap, side, coin, amount, minOut, note, privateNote, dryRun }) {
      if (!wallet) throw new Plain('Set INKGENTIC_KEY to the agent’s own key. Never use the owner’s key here.')
      const locked = hasKey(snap.writerKey), until = deadline()
      if (locked && !keyring) throw new Plain('This pen wants a quantum signature on every trade. Set INKGENTIC_QUANTUM.')
      if (locked && !keyring.fits(snap.writerKey)) throw new Plain('This pen expects another quantum key. Ask the owner to set yours: run `card` and send them the line.')
      if (privateNote && snap.readerKeyAt === zeroAddress) throw new Plain('This pen has no key for sealed notes, so a private note cannot be sent.')
      const sealedNote = privateNote ? seal(await readStored(client, snap.readerKeyAt), pen, privateNote) : '0x'
      const call = (quantumSig) => ({ account, address: pen, abi: penAbi, functionName: side, args: [coin.coin, amount, minOut, until, note, sealedNote, quantumSig] })
      // rehearse without the quantum key, so that asking never uses up a one-time signature
      await client.simulateContract({ ...call('0x'), stateOverride: locked ? withoutWriterKey(pen) : undefined })
      const about = { quantumSigned: locked, sealedNote: !!privateNote }
      if (dryRun) return { ...about, sent: false, note: 'Dry run. The contract would accept this trade now.' }
      const signature = locked ? toHex(await keyring.sign(Number(snap.writerKey.next), tradeDigest({ chainId: ink.id, pen, side, coin: coin.coin, amount, minOut, deadline: until, note, sealedNote }))) : '0x'
      const request = call(signature)
      const hash = await wallet.writeContract({ ...request, gas: roomy(await client.estimateContractGas(request)) })
      const receipt = await client.waitForTransactionReceipt({ hash, timeout: 60_000 })
      if (receipt.status !== 'success') throw new Plain(`The trade was refused on chain: ${hash}`)
      return { ...about, sent: true, tx: hash }
    },
  }
}

const names = new Map()
/** Symbol and decimals of a coin; they never change, so they are read once. */
export async function describe(client, coin) {
  const id = `${client.transport.url ?? ''}${coin}`
  if (!names.has(id)) {
    const read = (functionName) => client.readContract({ address: coin, abi: erc20Abi, functionName })
    names.set(id, Promise.all([read('symbol'), read('decimals')]).then(([symbol, decimals]) => ({ symbol: String(symbol).slice(0, 20), decimals })).catch((e) => { names.delete(id); throw e }))
  }
  return names.get(id)
}

function agentWith(client, book) {
  const { pen, account, keyring } = book
  const coinsOf = (snap) => Promise.all(snap.coins.map(async (c) => ({ ...c, ...(await describe(client, c.coin)) })))
  /** The pen with symbols, and what each holding would sell for now (null when the quote fails). */
  async function holdings() {
    const snap = await book.snapshot()
    return { snap, coins: await Promise.all((await coinsOf(snap)).map(async (c) => ({ ...c, worth: c.held > 0n ? await quote(client, { ...c, side: 'sell', amount: c.held, hint: account?.address }).catch(() => null) : 0n }))) }
  }
  async function find(which) {
    const snap = await book.snapshot(), list = await coinsOf(snap)
    const hits = list.filter((c) => c.coin.toLowerCase() === which.toLowerCase() || c.symbol.toLowerCase() === which.toLowerCase())
    if (hits.length > 1) throw new Plain(`Two coins on this pen are called ${which}. Use the address.`)
    if (!hits.length) throw new Plain(`${which} is not on this pen. It has: ${list.map((c) => c.symbol).join(', ') || 'no coins'}.`)
    return { snap, coin: hits[0] }
  }

  async function status() {
    const [{ snap: s, coins }, gas] = await Promise.all([holdings(), book.gas()])
    return {
      pen, practice: book.practice, name: s.name, owner: s.owner, writer: s.writer, youAreTheWriter: account ? account.address === s.writer : null,
      stopped: s.capped, expires: new Date(Number(s.limits.expiry) * 1000).toISOString(),
      ethInPen: formatEther(s.ethBalance), mostPerBuyEth: formatEther(s.limits.perBuy), leftTodayEth: formatEther(s.leftToday),
      buyingStopsAtLossEth: formatEther(s.limits.maxLoss), lowestSalePctOfCost: 100 - s.limits.maxSaleLossBps / 100,
      agentGasEth: gas === null ? null : formatEther(gas),
      quantum: {
        everyTradeNeedsQuantumSignature: hasKey(s.writerKey), yourKeyFits: hasKey(s.writerKey) ? keyring?.fits(s.writerKey) ?? false : null,
        signaturesLeft: hasKey(s.writerKey) ? 1024 - Math.max(Number(s.writerKey.next), keyring?.fits(s.writerKey) ? keyring.next() : 0) : null,
        ownerNeedsRecoveryCode: hasKey(s.ownerKey), canSealNotes: s.readerKeyAt !== zeroAddress,
      },
      bookedResultEth: formatEther(s.booked), trades: Number(s.lineCount),
      holdings: coins.map((c) => ({
        symbol: c.symbol, address: c.coin, canBuy: c.listed, held: formatUnits(c.held, c.decimals), paidEth: formatEther(c.cost),
        sellsNowForEth: c.worth === null ? null : formatEther(c.worth),
        resultPct: c.worth !== null && c.cost > 0n ? Number(((c.worth - c.cost) * 10_000n) / c.cost) / 100 : null,
      })),
    }
  }

  async function ledger(take = 20) {
    const [snap, rows] = await Promise.all([book.snapshot(), book.lines(take)]), list = await coinsOf(snap)
    return rows.map((r) => {
      const c = list.find((x) => x.coin === r.coin)
      return { at: new Date(Number(r.at) * 1000).toISOString(), did: ['bought', 'sold', 'owner sold'][r.kind], symbol: c.symbol, coins: formatUnits(r.coinAmount, c.decimals), eth: formatEther(r.ethAmount), resultEth: formatEther(r.result), reason: r.note, quantumSigned: r.quantum, hasSealedNote: r.sealedNote !== zeroAddress }
    })
  }

  async function check(which, ethAmount = '0.01') {
    const { coin } = await find(which)
    return checkCoin(client, coin, ethAmount)
  }

  async function trade(side, { coin: which, amount: raw, reason, privateNote, slippagePct = 3, dryRun = true }) {
    if (!(slippagePct > 0 && slippagePct <= 20)) throw new Plain('Slippage must be above 0 and at most 20 percent.')
    if (privateNote && Buffer.byteLength(privateNote) > MAX_PRIVATE) throw new Plain(`A private note can have at most ${MAX_PRIVATE} bytes.`)
    if (!(side === 'buy' ? /^\d*\.?\d+$/ : /^(\d*\.?\d+%?|all)$/).test(raw ?? '')) throw new Plain(side === 'buy' ? 'Say how much ETH to spend, such as 0.01.' : 'Say how much to sell: a number of coins, a share such as 50%, or all.')
    if (/%$/.test(raw) && Number(raw.slice(0, -1)) > 100) throw new Plain('A share can be at most 100%.')
    const { snap, coin } = await find(which)
    const amount = side === 'buy' ? parseEther(raw) : /%$/.test(raw) ? (coin.held * BigInt(Math.round(Number(raw.slice(0, -1)) * 100))) / 10_000n : raw === 'all' ? coin.held : parseUnits(raw, coin.decimals)
    if (amount <= 0n) throw new Plain('There is nothing to trade.')
    if (side === 'sell' && amount > coin.held) throw new Plain(`The pen holds only ${formatUnits(coin.held, coin.decimals)} ${coin.symbol}.`)
    const out = await quote(client, { ...coin, side, amount, hint: isAddress(pen) ? pen : undefined })
    const minOut = less(out, slippagePct), note = reason ?? ''
    const done = await book.trade({ snap, side, coin, amount, out, minOut, note, privateNote, dryRun })
    const show = (x, isEth) => (isEth ? `${formatEther(x)} ETH` : `${formatUnits(x, coin.decimals)} ${coin.symbol}`)
    return { side, symbol: coin.symbol, pay: show(amount, side === 'buy'), expect: show(out, side === 'sell'), atLeast: show(minOut, side === 'sell'), reason, ...done }
  }

  return { client, pen, practice: book.practice, account, keyring, snapshot: book.snapshot, lines: book.lines, holdings, status, ledger, check, trade, find }
}

/** Quote, round-trip cost and market numbers for any Hookit coin. */
export async function checkCoin(client, coin, ethAmount = '0.01') {
  if (!/^\d*\.?\d{1,18}$/.test(ethAmount) || !(Number(ethAmount) > 0)) throw new Plain('Say an amount of ETH above 0, such as 0.01.')
  const { symbol, decimals } = coin.decimals === undefined ? await describe(client, coin.coin) : coin
  const [trip, market] = await Promise.all([roundTrip(client, coin, parseEther(ethAmount)), fetchMarket(coin.coin).catch(() => null)])
  return {
    symbol, address: coin.coin, forEth: ethAmount, youGet: formatUnits(trip.coins, decimals), sellingStraightBackPaysEth: formatEther(trip.ethBack),
    roundTripCostPct: Number(((1 - trip.kept) * 100).toFixed(2)),
    market: market && { priceEth: market.price, change1hPct: market.change1h, change6hPct: market.change6h, change24hPct: market.change24h, volume24hEth: formatEther(BigInt(market.volume24h ?? 0)), trades24h: market.trades24h, buys24h: market.buyCount24h, sells24h: market.sellCount24h },
  }
}

/** Finds coins of Hookit's list by symbol or address. A symbol that two coins share is refused. */
export async function pickCoins(wanted, list) {
  const all = list ?? await fetchCoins()
  return wanted.map((w) => {
    const hits = all.filter((c) => c.address.toLowerCase() === w.toLowerCase() || c.symbol.toLowerCase() === w.toLowerCase())
    if (!hits.length) throw new Plain(`${w} is not among the 200 ETH coins with the most liquidity on Hookit.`)
    if (hits.length > 1) throw new Plain(`${hits.length} coins are called ${w}. Use the address: ${hits.map((h) => h.address).join(', ')}`)
    return hits[0]
  })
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

export const explain = (e) => (e instanceof Plain || e instanceof PlanError || e instanceof HookitError ? e.message : plainError(e))
