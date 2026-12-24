// Watches pens and tells the owner what happened. It only reads, so it needs no key.
// Messages wait in a file until they are delivered, so a restart or a dead network loses none.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { formatEther, getAddress, isAddress } from 'viem'
import { RPC, readLines, readPen, reader } from '../shared/ink.js'
import { hasKey } from '../shared/quantum.js'
import { alertKey } from '../shared/listing.js'
import { describe, explain } from './core.mjs'
import { Plain, home, writeWhole } from './plain.mjs'

const eth = (x) => `${Number(formatEther(BigInt(x))).toPrecision(4).replace(/\.?0+$/, '')} ETH`
const date = (s) => new Date(Number(s) * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
const DAY = 86400, LOW_GAS = 200_000_000_000_000n // 0.0002 ETH

/** What we remember of a pen between two looks. Numbers are strings, so it can be saved. */
export const digest = (s, gas) => ({
  name: s.name, writer: s.writer, capped: s.capped, eth: String(s.ethBalance), lines: Number(s.lineCount), booked: String(s.booked), maxLoss: String(s.limits.maxLoss),
  limits: [s.limits.perBuy, s.limits.perDay, s.limits.maxLoss, s.limits.maxSaleLossBps, s.limits.expiry].map(String), expiry: Number(s.limits.expiry), unlockAt: Number(s.unlockAt),
  writerKey: s.writerKey.root, writerNext: Number(s.writerKey.next), ownerKey: s.ownerKey.root, coins: s.coins.filter((c) => c.listed).map((c) => c.coin).sort(), gas: String(gas),
})

/** Pure: the events between two looks at one pen. `urgent` ones need the owner soon. */
export function compare(a, b, lines, now) {
  const out = [], say = (type, text, urgent = false) => out.push({ type, text, urgent })
  for (const l of lines) {
    const verb = ['Bought', 'Sold', 'Owner sold'][l.kind], result = l.kind ? `, result ${BigInt(l.result) >= 0n ? '+' : ''}${eth(l.result)}` : ''
    say('trade', `${verb} ${l.symbol} for ${eth(l.ethAmount)}${result}. “${l.note}”`)
  }
  if (b.unlockAt && b.unlockAt !== a?.unlockAt) say('unlock_asked', `Someone with the owner’s wallet asked to remove the quantum lock. It can come off on ${date(b.unlockAt)}. If that was not you, use your recovery code to cancel it and move the money.`, true)
  if (b.unlockAt && a && b.unlockAt === a.unlockAt && b.unlockAt - now < DAY && !(a.told?.unlock_soon)) say('unlock_soon', `The quantum lock can be removed ${b.unlockAt <= now ? 'now' : `on ${date(b.unlockAt)}`}. If you did not ask for that, act today.`, true)
  const loss = -BigInt(b.booked), most = BigInt(b.maxLoss)
  if (loss > 0n && loss >= most && !a?.told?.loss_limit) say('loss_limit', `The loss limit is reached (${eth(loss)} of ${eth(most)}). The agent cannot buy any more.`, true)
  else if (loss > 0n && loss * 10n >= most * 8n && !a?.told?.loss_near) say('loss_near', `The agent’s sales lost ${eth(loss)}. Buying stops at ${eth(most)}.`)
  if (b.expiry <= now && !a?.told?.ended) say('ended', 'The end date has passed. The agent can no longer trade.', true)
  else if (b.expiry - now < 3 * DAY && b.expiry > now && !a?.told?.ends_soon) say('ends_soon', `The pen ends on ${date(b.expiry)}. After that the agent cannot sell either.`)
  if (BigInt(b.gas) < LOW_GAS && !a?.told?.low_gas) say('low_gas', `The agent has ${eth(b.gas)} left for network fees.`, true)
  if (hasKey({ root: b.writerKey }) && b.writerNext >= 924 && !a?.told?.few_signatures) say('few_signatures', `The agent’s quantum key has ${1024 - b.writerNext} signatures left. Make new keys soon.`)
  if (!a) return out
  if (a.capped !== b.capped) say(b.capped ? 'cap_on' : 'cap_off', b.capped ? 'The cap is on. The agent is stopped.' : 'The cap is off. The agent can trade again.', !b.capped)
  if (a.unlockAt && !b.unlockAt) say('unlock_over', hasKey({ root: b.ownerKey }) ? 'The request to remove the quantum lock was cancelled.' : 'The quantum lock is off.', !hasKey({ root: b.ownerKey }))
  if (a.ownerKey !== b.ownerKey && !a.unlockAt) say('owner_key', hasKey({ root: b.ownerKey }) ? 'The owner’s quantum lock was set or changed.' : 'The owner’s quantum lock was removed.', true)
  if (a.writerKey !== b.writerKey) say('agent_key', hasKey({ root: b.writerKey }) ? 'The agent’s quantum key was changed.' : 'The agent’s quantum key was removed.', true)
  if (a.limits.join() !== b.limits.join()) say('limits', `The limits changed: ${eth(b.limits[0])} per buy, ${eth(b.limits[1])} per day, buying stops after losing ${eth(b.limits[2])}, ends ${date(b.limits[4])}.`, true)
  if (a.coins.join() !== b.coins.join()) say('coins', `The coin list changed. It has ${b.coins.length} coins now.`, true)
  const traded = lines.reduce((t, l) => t + (l.kind === 0 ? -BigInt(l.ethAmount) : BigInt(l.ethAmount)), 0n), moved = BigInt(b.eth) - BigInt(a.eth) - traded
  if (moved < 0n) say('withdrawn', `${eth(-moved)} left the pen, not through a trade.`, true)
  if (moved > 0n) say('added', `${eth(moved)} was added to the pen.`)
  return out
}
/** Warnings are said once; they are armed again when the situation has passed. */
const remember = (a, b, events, now) => {
  const told = { ...a?.told }, loss = -BigInt(b.booked)
  for (const e of events) told[e.type] = true
  if (!b.unlockAt) delete told.unlock_soon
  if (loss < BigInt(b.maxLoss)) delete told.loss_limit
  if (loss * 10n < BigInt(b.maxLoss) * 8n) delete told.loss_near
  if (b.expiry > now) delete told.ended
  if (b.expiry - now >= 3 * DAY) delete told.ends_soon
  if (BigInt(b.gas) >= LOW_GAS) delete told.low_gas
  if (b.writerNext < 924) delete told.few_signatures
  return { ...b, told }
}

/** Where messages go. Each returns only after the other side took it, and throws otherwise. */
export function channels(env = process.env, log = console.log) {
  const list = [{ name: 'screen', urgentOnly: false, send: async (e) => log(`${date(e.at)}  ${e.urgent ? '!! ' : ''}${e.name}: ${e.text}`) }]
  const post = async (url, body, headers = {}) => {
    const r = await fetch(url, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', ...headers }, body, signal: AbortSignal.timeout(15_000) })
    if (!r.ok) throw new Error(`answered ${r.status}`)
  }
  if (env.INKGENTIC_WEBHOOK) {
    const url = new URL(env.INKGENTIC_WEBHOOK), local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname)
    if (url.protocol !== 'https:' && !local) throw new Plain('INKGENTIC_WEBHOOK must start with https://')
    const key = env.INKGENTIC_ALERT_SEED ? alertKey(env.INKGENTIC_ALERT_SEED) : null
    list.push({ name: 'webhook', send: (e) => { const body = JSON.stringify(e); return post(url, body, key ? { 'x-inkgentic-signature': key.sign(body), 'x-inkgentic-key': key.fingerprint } : {}) } })
  }
  if (env.INKGENTIC_TELEGRAM_TOKEN && env.INKGENTIC_TELEGRAM_CHAT) list.push({ name: 'telegram', send: (e) => post(`${env.INKGENTIC_TELEGRAM_API || 'https://api.telegram.org'}/bot${env.INKGENTIC_TELEGRAM_TOKEN}/sendMessage`, JSON.stringify({ chat_id: env.INKGENTIC_TELEGRAM_CHAT, text: `${e.urgent ? '‼️ ' : ''}${e.name}\n${e.text}`, link_preview_options: { is_disabled: true } })).catch((x) => { throw new Error(String(x.message).startsWith('answered') ? x.message : 'could not be reached') }) })
  return list
}

export function watcher(pens, { env = process.env, client = reader(env.INKGENTIC_RPC || RPC), log = console.log, to = channels(env, log), now = () => Math.floor(Date.now() / 1000) } = {}) {
  const bad = pens.find((p) => !isAddress(p))
  if (bad !== undefined || !pens.length) throw new Plain('Name the pens to watch by address.')
  const list = pens.map((p) => getAddress(p)), path = join(home(env), 'watch.json')
  const load = () => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : { pens: {}, waiting: [] })
  const failing = new Map()
  async function look() {
    const all = load()
    for (const pen of list) {
      try {
        const block = await client.getBlockNumber({ cacheTime: 0 }), s = await readPen(client, pen, block), gas = await client.getBalance({ address: s.writer })
        const a = all.pens[pen], b = digest(s, gas), fresh = a ? Math.max(0, b.lines - a.lines) : 0
        const raw = fresh ? await readLines(client, pen, 0, Math.min(fresh, 1000), block) : []
        const lines = await Promise.all([...raw].reverse().map(async (l) => ({ ...l, kind: Number(l.kind), symbol: (await describe(client, l.coin)).symbol })))
        const events = compare(a, b, lines, now())
        for (const [i, e] of events.entries()) all.waiting.push({ id: createHash('sha256').update(JSON.stringify([pen, now(), i, e])).digest('hex').slice(0, 24), at: now(), pen, name: s.name, ...e, left: to.map((c) => c.name) })
        all.pens[pen] = remember(a, b, events, now())
        if (failing.delete(pen)) log(`${s.name}: reading works again`)
      } catch (e) { const n = (failing.get(pen) ?? 0) + 1; failing.set(pen, n); if (n === 1 || n % 30 === 0) log(`${pen}: could not be read (${explain(e)})`) }
    }
    writeWhole(path, JSON.stringify(all)) // first remember, then send: a crash repeats a message rather than losing it
    for (const channel of to) for (const e of all.waiting) {
      if (!e.left.includes(channel.name)) continue
      const { left, ...body } = e
      try { await channel.send(body); e.left = e.left.filter((x) => x !== channel.name) } catch (x) { log(`${channel.name}: ${x.message}. ${all.waiting.length} waiting.`); break }
    }
    // a channel that is no longer set up must not keep messages for ever
    all.waiting = all.waiting.filter((e) => e.left.some((n) => to.some((c) => c.name === n)) && now() - e.at < 7 * DAY).slice(-500)
    writeWhole(path, JSON.stringify(all))
    return all
  }
  return { look }
}
