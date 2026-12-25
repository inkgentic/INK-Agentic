// Watches pens and purses and tells the owner what happened. It only reads, so it needs no key.
// Messages wait in a file until they are delivered, so a restart or a dead network loses none.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { formatEther, getAddress, isAddress } from 'viem'
import { AGENTS, PURSE_KIND, purseAbi, pursesAbi, readJobs, readPurse, showMoney } from '../shared/agents.js'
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
/** The same for a purse. `jobs`: work this purse pays for that is delivered and waits for a word. */
export const digestPurse = (s, gas, jobs) => ({
  name: s.name, agent: s.agent, capped: s.capped, lines: Number(s.lineCount), expiry: Number(s.expiry), anyone: s.payAnyone, payees: s.payees.map((x) => x.toLowerCase()).sort(), key: s.keyRoot, keyNext: s.keyNext, gas: String(gas), jobs,
  money: Object.fromEntries(s.tokens.map((t) => [t.token, { has: String(t.balance), one: String(t.perPayment), day: String(t.perDay) }])),
})
/** Pure. `open` is what services may still collect after an authorization, per token; it goes into the next look. */
export function comparePurse(a, b, lines, now) {
  const out = [], say = (type, text, urgent = false) => out.push({ type, text, urgent }), told = (k) => a?.told?.[k], open = { ...a?.open }
  for (const l of lines) say('payment', `${{ paid: 'Paid', authorized: 'Allowed a service to collect', 'hidden payment': 'Paid privately', hired: 'Locked for a job' }[PURSE_KIND[l.kind]]} ${showMoney(BigInt(l.amount), l.token)}, to ${l.to}. “${l.memo}”`)
  if (b.expiry <= now && !told('ended')) say('ended', 'The end date has passed. The agent can no longer pay.', true)
  else if (b.expiry - now < 3 * DAY && b.expiry > now && !told('ends_soon')) say('ends_soon', `The purse ends on ${date(b.expiry)}.`)
  if (BigInt(b.gas) < LOW_GAS && !told('low_gas')) say('low_gas', `The agent has ${eth(b.gas)} left for network fees.`, true)
  if (hasKey({ root: b.key }) && b.keyNext >= 924 && !told('few_signatures')) say('few_signatures', `The agent’s quantum key has ${1024 - b.keyNext} signatures left. Make new keys soon.`)
  for (const j of b.jobs) {
    if (!told(`job_${j.id}`)) say(`job_${j.id}`, `Job ${j.id} was delivered: “${j.brief}”. Judge it before ${date(j.judgeBy)}. After that the worker is paid ${j.pays} without your word.`)
    if (j.judgeBy - now < DAY && !told(`job_last_${j.id}`)) say(`job_last_${j.id}`, `Job ${j.id} is paid by itself ${j.judgeBy <= now ? 'now' : `on ${date(j.judgeBy)}`} if nobody judges it.`, true)
  }
  if (!a) return { events: out, open }
  if (a.capped !== b.capped) say(b.capped ? 'cap_on' : 'cap_off', b.capped ? 'The cap is on. The agent cannot pay.' : 'The cap is off. The agent can pay again.', !b.capped)
  if (a.agent !== b.agent || a.key !== b.key) say('agent_key', a.agent !== b.agent ? `The purse has another agent now: ${b.agent}.` : hasKey({ root: b.key }) ? 'The agent’s quantum key was changed.' : 'The agent’s quantum key was removed.', true)
  if (a.expiry !== b.expiry) say('end_date', `The end date is now ${date(b.expiry)}.`, true)
  if (a.anyone !== b.anyone) say('anyone', b.anyone ? 'The purse may pay anyone now.' : 'The purse may pay listed addresses only now.', b.anyone)
  const added = b.payees.filter((x) => !a.payees.includes(x)), gone = a.payees.filter((x) => !b.payees.includes(x))
  if (added.length) say('payees', `It may now pay ${added.join(', ')}.`, true)
  if (gone.length) say('payees_off', `It may no longer pay ${gone.join(', ')}.`)
  for (const [token, m] of Object.entries(b.money)) {
    const was = a.money[token] ?? { has: '0', one: '0', day: '0' }, show = (x) => showMoney(BigInt(x), token), of = lines.filter((l) => l.token === token), sum = (list) => list.reduce((t, l) => t + BigInt(l.amount), 0n)
    if (was.one !== m.one || was.day !== m.day) say('limits', m.one === '0' ? `It can no longer spend ${show(1).split(' ').slice(1).join(' ')}.` : `New limits: ${show(m.one)} per payment, ${show(m.day)} per day.`, BigInt(m.one) > BigInt(was.one) || BigInt(m.day) > BigInt(was.day))
    const waits = [...(open[token] ?? []), ...of.filter((l) => PURSE_KIND[l.kind] === 'authorized').map((l) => ({ at: Number(l.at), left: String(l.amount) }))]
    let moved = BigInt(m.has) - BigInt(was.has) + sum(of.filter((l) => PURSE_KIND[l.kind] !== 'authorized'))
    for (const w of waits) if (moved < 0n) { const taken = -moved < BigInt(w.left) ? -moved : BigInt(w.left); w.left = String(BigInt(w.left) - taken); moved += taken }
    if (moved < 0n) say('withdrawn', `${show(-moved)} left the purse, not through a payment.`, true)
    if (moved > 0n) say('added', `${show(moved)} came into the purse.`)
    open[token] = waits.filter((w) => w.left !== '0' && now - w.at < 2 * DAY) // an authorization lasts a day at most
    if (BigInt(m.one) > 0n && BigInt(m.has) < BigInt(m.one) && BigInt(was.has) >= BigInt(was.one) && BigInt(was.has) > 0n) say('low_money', `Only ${show(m.has)} left, less than one full payment.`)
  }
  return { events: out, open }
}
const rememberPurse = (a, b, events, open, now) => {
  const told = Object.fromEntries(Object.entries(a?.told ?? {}).filter(([k]) => { const id = /^job_(?:last_)?(\d+)$/.exec(k)?.[1]; return id === undefined || b.jobs.some((j) => String(j.id) === id) }))
  for (const e of events) told[e.type] = true
  if (b.expiry > now) delete told.ended
  if (b.expiry - now >= 3 * DAY) delete told.ends_soon
  if (BigInt(b.gas) >= LOW_GAS) delete told.low_gas
  if (b.keyNext < 924) delete told.few_signatures
  return { ...b, kind: 'purse', open, told }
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
  if (bad !== undefined || !pens.length) throw new Plain('Name the pens and purses to watch by address.')
  const list = pens.map((p) => getAddress(p)), path = join(home(env), 'watch.json')
  const load = () => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : { pens: {}, waiting: [] })
  const failing = new Map()
  const kinds = new Map()
  /** Only the purses contract knows which purses are real; everything else is read as a pen. */
  async function isPurse(address) {
    if (!kinds.has(address)) {
      // a pen answers snapshot() in another shape, so any failure here means "not a purse"; `look` keeps that answer only once the pen could be read
      const owner = await readPurse(client, address, 0).then((r) => r.snap.owner, () => null)
      const of = owner ? await client.readContract({ address: AGENTS.purses, abi: pursesAbi, functionName: 'pursesOf', args: [owner] }).catch(() => []) : []
      if (!of.some((x) => x.toLowerCase() === address.toLowerCase())) return false
      kinds.set(address, true)
    }
    return kinds.get(address)
  }
  /** Newest first, without lines that arrived after the snapshot. */
  async function newLines(purse, fresh, count) {
    const of = (functionName, args = []) => client.readContract({ address: purse, abi: purseAbi, functionName, args }), all = []
    const later = Number((await of('snapshot')).lineCount) - count
    while (all.length < fresh) { const part = await of('lines', [BigInt(later + all.length), BigInt(Math.min(200, fresh - all.length))]); if (!part.length) break; all.push(...part) }
    return all
  }
  async function lookAtPurse(purse, a) {
    const { snap } = await readPurse(client, purse, 0), fresh = a ? Math.max(0, Number(snap.lineCount) - a.lines) : 0
    const [gas, jobs, lines] = await Promise.all([client.getBalance({ address: snap.agent }), readJobs(client, { party: purse, take: 50 }), fresh ? newLines(purse, fresh, Number(snap.lineCount)) : []])
    const waiting = jobs.filter((j) => j.state === 'delivered' && j.client.toLowerCase() === purse.toLowerCase()).map((j) => ({ id: j.id, brief: j.brief, pays: j.pays, judgeBy: Date.parse(j.judgeBy) / 1000 }))
    const b = digestPurse(snap, gas, waiting), { events, open } = comparePurse(a, b, [...lines].reverse().map((l) => ({ ...l, kind: Number(l.kind) })), now())
    return { name: snap.name, events, state: rememberPurse(a, b, events, open, now()) }
  }
  async function look() {
    const all = load()
    for (const pen of list) {
      try {
        if (all.pens[pen]?.kind === 'purse' || (await isPurse(pen))) {
          const { name, events, state } = await lookAtPurse(pen, all.pens[pen])
          for (const [i, e] of events.entries()) all.waiting.push({ id: createHash('sha256').update(JSON.stringify([pen, now(), i, e])).digest('hex').slice(0, 24), at: now(), purse: pen, name, ...e, left: to.map((c) => c.name) })
          all.pens[pen] = state
          if (failing.delete(pen)) log(`${name}: reading works again`)
          continue
        }
        const block = await client.getBlockNumber({ cacheTime: 0 }), s = await readPen(client, pen, block), gas = await client.getBalance({ address: s.writer })
        const a = all.pens[pen], b = digest(s, gas), fresh = a ? Math.max(0, b.lines - a.lines) : 0
        const raw = fresh ? await readLines(client, pen, 0, Math.min(fresh, 1000), block) : []
        const lines = await Promise.all([...raw].reverse().map(async (l) => ({ ...l, kind: Number(l.kind), symbol: (await describe(client, l.coin)).symbol })))
        const events = compare(a, b, lines, now())
        for (const [i, e] of events.entries()) all.waiting.push({ id: createHash('sha256').update(JSON.stringify([pen, now(), i, e])).digest('hex').slice(0, 24), at: now(), pen, name: s.name, ...e, left: to.map((c) => c.name) })
        all.pens[pen] = remember(a, b, events, now()); kinds.set(pen, false)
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
