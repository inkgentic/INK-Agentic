// Payments that repeat. Pure: which period is it, and what comes next. What was already paid is read from the purse's own lines.
import { isAddress } from 'viem'
import { readMoney } from './agents.js'
const UNIT = { h: 3600, d: 86400, w: 604800 }, KEYS = ['name', 'to', 'amount', 'token', 'every', 'from', 'times', 'reason']
const fail = (text) => { throw new Error(text) }

export function readSchedule(json) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.payments) || !json.payments.length || json.payments.length > 50 || Object.keys(json).length !== 1) fail('The file needs a "payments" list with 1 to 50 entries, and nothing else.')
  const seen = new Set()
  return json.payments.map((p, i) => {
    const what = p?.name ? `"${p.name}"` : `Payment ${i + 1}`
    for (const k of Object.keys(p ?? {})) if (!KEYS.includes(k)) fail(`${what}: "${k}" is not something a payment knows.`)
    if (!/^[A-Za-z0-9][\w-]{0,23}$/.test(p?.name ?? '')) fail(`${what}: "name" has 1 to 24 letters, digits, - or _.`)
    if (seen.has(p.name.toLowerCase())) fail(`${what}: each name can be used once.`)
    seen.add(p.name.toLowerCase())
    if (!isAddress(p.to ?? '')) fail(`${what}: "to" must be an address. Names in the directory can be taken by others.`)
    let m; try { m = readMoney(p.amount, p.token ?? 'USDC') } catch (e) { fail(`${what}: ${e.message}`) }
    const e = /^([1-9]\d{0,3})(h|d|w|mo)$/.exec(p.every ?? '')
    if (!e) fail(`${what}: "every" must look like 12h, 1d, 2w or 1mo.`)
    const from = /^\d{4}-\d\d-\d\d$/.test(p.from ?? '') ? Date.parse(`${p.from}T00:00:00Z`) / 1000 : NaN
    if (!Number.isFinite(from) || new Date(from * 1000).toISOString().slice(0, 10) !== p.from) fail(`${what}: "from" is the first day, such as 2027-01-01.`)
    if (p.times !== undefined && !(Number.isInteger(p.times) && p.times > 0 && p.times <= 10_000)) fail(`${what}: "times" is a whole number above 0.`)
    const reason = String(p.reason ?? '').trim()
    if (!reason || new TextEncoder().encode(reason).length > 110) fail(`${what}: give a "reason" of 1 to 110 bytes. It is public.`)
    return { name: p.name, to: p.to, amount: String(p.amount), token: m.symbol, units: m.amount, address: m.address, every: p.every, count: +e[1], unit: e[2], from, times: p.times ?? Infinity, reason }
  })
}
/** Start of period k (0 is the first). A month that is too short pays on its last day. */
export function startOf(p, k) {
  if (p.unit !== 'mo') return p.from + k * p.count * UNIT[p.unit]
  const d = new Date(p.from * 1000), m = d.getUTCMonth() + k * p.count, last = new Date(Date.UTC(d.getUTCFullYear(), m + 1, 0)).getUTCDate()
  return Date.UTC(d.getUTCFullYear(), m, Math.min(d.getUTCDate(), last)) / 1000
}
/** { n, start, next }: the period we are in, counted from 1. n is 0 before the first day; next is null after the last. */
export function periodAt(p, now) {
  if (now < p.from) return { n: 0, start: null, next: p.from }
  let k = p.unit === 'mo' ? Math.max(0, Math.floor((now - p.from) / (31 * 86400) / p.count) - 1) : Math.floor((now - p.from) / (p.count * UNIT[p.unit]))
  while (startOf(p, k + 1) <= now) k++
  return { n: k + 1, start: startOf(p, k), next: k + 1 < p.times ? startOf(p, k + 1) : null }
}
export const memoOf = (p, n) => `${p.name} #${n}: ${p.reason}`
/** Paid already in this period? lines: the purse's, any order. The name decides, so a changed amount does not pay twice. */
export const paidIn = (p, start, lines) => lines.some((l) => Number(l.at) >= start && Number(l.kind) === 0 && new RegExp(`^${p.name} #\\d+: `, 'i').test(l.memo))
/** What the next `days` cost, per kind of money, not counting what is paid already. */
export function outlook(list, lines, now, days = 30) {
  const need = new Map(), end = now + days * 86400
  for (const p of list) {
    const { n, start } = periodAt(p, now)
    for (let k = Math.max(0, n - 1); k < p.times && startOf(p, k) < end; k++) if (k !== n - 1 || !paidIn(p, start, lines)) need.set(p.address, (need.get(p.address) ?? 0n) + p.units)
  }
  return need
}
