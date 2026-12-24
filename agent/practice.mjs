// A practice pen: pretend ETH in a file on this computer, real prices. Every trade asks Hookit's router what it
// would pay right now, and the same limits are checked as in contracts/Inkgentic.sol. Nothing is sent to Ink.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseEther, zeroAddress } from 'viem'
import { Plain, home, refusal, writeWhole } from './plain.mjs'
import { NO_KEY } from '../shared/quantum.js'

const WHO = '0x000000000000000000000000000000000000dEaD'
const fileOf = (name, env) => {
  if (!/^[a-z0-9-]{1,30}$/i.test(name)) throw new Plain('A practice pen’s name has 1 to 30 letters, digits or dashes.')
  return join(home(env), 'practice', `${name}.json`)
}
const pack = (x) => JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? { $int: String(v) } : v), 1)
const unpack = (text) => JSON.parse(text, (_, v) => (v && typeof v === 'object' && typeof v.$int === 'string' ? BigInt(v.$int) : v))

export const listPractice = (env) => { const dir = join(home(env), 'practice'); return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : [] }

export function newPractice({ name = 'main', eth = '0.5', coins, perBuy = '0.02', perDay = '0.1', maxLoss = '0.1', maxSaleLossPct = 50, days = 90, replace = false }, env) {
  const path = fileOf(name, env)
  if (existsSync(path) && !replace) throw new Plain(`There is already a practice pen called ${name}. Choose another name, or add --replace to start it again.`)
  if (!coins?.length || coins.length > 24) throw new Plain('A pen needs 1 to 24 coins.')
  const limits = { perBuy: parseEther(perBuy), perDay: parseEther(perDay), maxLoss: parseEther(maxLoss), maxSaleLossBps: Math.round(maxSaleLossPct * 100), expiry: Math.floor(Date.now() / 1000) + days * 86400 }
  if (!(limits.perBuy > 0n) || limits.perBuy > limits.perDay || !(limits.maxSaleLossBps >= 0 && limits.maxSaleLossBps <= 10_000) || !(days > 0)) throw refusal('BadLimits')
  const book = {
    name, capped: false, limits, startEth: parseEther(eth), eth: parseEther(eth), day: 0, spentToday: 0n, totalBought: 0n, totalSold: 0n, booked: 0n, openedAt: Math.floor(Date.now() / 1000),
    coins: coins.map((c) => ({ coin: c.address, listed: true, factory: c.factory, launchId: BigInt(c.launchId), held: 0n, cost: 0n })), ledger: [],
  }
  if (!(book.eth > 0n)) throw new Plain('Start with more than 0 ETH.')
  writeWhole(path, pack(book))
  return book
}

export function openPractice(client, name, env, now = () => Math.floor(Date.now() / 1000)) {
  const path = fileOf(name, env)
  const read = () => { if (!existsSync(path)) throw new Plain(`There is no practice pen called ${name}. Make one: node agent/cli.mjs practice --coins HKT --eth 0.5${name === 'main' ? '' : ` --name ${name}`}`); return unpack(readFileSync(path, 'utf8')) }
  read()
  return {
    pen: `practice:${name}`, account: { address: WHO }, keyring: null, practice: true,
    gas: async () => null,
    async snapshot() {
      const b = read(), used = Math.floor(now() / 86400) === b.day ? b.spentToday : 0n
      return {
        owner: WHO, writer: WHO, name: b.name, capped: b.capped, limits: b.limits, ethBalance: b.eth, leftToday: used >= b.limits.perDay ? 0n : b.limits.perDay - used,
        totalBought: b.totalBought, totalSold: b.totalSold, booked: b.booked, lineCount: BigInt(b.ledger.length), startEth: b.startEth,
        writerKey: { ...NO_KEY, next: 0 }, ownerKey: { ...NO_KEY, next: 0 }, unlockAt: 0n, readerKeyAt: zeroAddress, coins: b.coins.map((c) => ({ ...c, balance: c.held })),
      }
    },
    lines: async (take = 200) => read().ledger.slice(-take).reverse(),
    async trade({ side, coin, amount, out, note, privateNote, dryRun }) {
      const b = read(), at = now(), l = b.limits, c = b.coins.find((x) => x.coin === coin.coin), today = Math.floor(at / 86400)
      if (privateNote) throw new Plain('A practice pen has no sealed notes.')
      if (b.capped) throw refusal('Capped')
      if (at > l.expiry) throw refusal('Expired')
      if (!Buffer.byteLength(note) || Buffer.byteLength(note) > 160) throw refusal('NeedsNote')
      const line = { at, kind: side === 'buy' ? 0 : 1, coin: c.coin, ethAmount: 0n, coinAmount: 0n, result: 0n, quantum: false, sealedNote: zeroAddress, note }
      if (side === 'buy') {
        if (amount > l.perBuy) throw refusal('OverPerBuy')
        if (b.booked < 0n && -b.booked >= l.maxLoss) throw refusal('LossLimitReached')
        if (today !== b.day) { b.day = today; b.spentToday = 0n }
        if (b.spentToday + amount > l.perDay) throw refusal('OverPerDay')
        if (amount > b.eth) throw new Plain('There is not enough ETH in the pen.')
        b.spentToday += amount; b.eth -= amount; b.totalBought += amount
        c.held += out; c.cost += amount
        Object.assign(line, { ethAmount: amount, coinAmount: out })
      } else {
        if (amount > c.held) throw new Plain('The pen does not hold that many.')
        const cost = (c.cost * amount) / c.held
        if (out < (cost * BigInt(10_000 - l.maxSaleLossBps)) / 10_000n) throw refusal('SaleTooFarBelowCost')
        c.cost -= cost; c.held -= amount; b.eth += out; b.totalSold += out; b.booked += out - cost
        Object.assign(line, { ethAmount: out, coinAmount: amount, result: out - cost })
      }
      const about = { practice: true, quantumSigned: false, sealedNote: false }
      if (dryRun) return { ...about, sent: false, note: 'Dry run. The practice pen would accept this trade now.' }
      b.ledger.push(line)
      writeWhole(path, pack(b))
      return { ...about, sent: true, tx: `practice line ${b.ledger.length}` }
    },
  }
}
