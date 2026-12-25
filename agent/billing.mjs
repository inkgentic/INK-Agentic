// Asking for money and paying on time: invoices, and payments that repeat. Money only ever leaves through the purse.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { purseAbi, readPurse, showMoney } from '../shared/agents.js'
import { ink } from '../shared/ink.js'
import { SITE, checkInvoice, draftInvoice, finishInvoice, invoiceLink, invoiceText, readInvoice } from '../shared/invoice.js'
import { memoOf, outlook, paidIn, periodAt, readSchedule } from '../shared/schedule.js'
import { explain } from './core.mjs'
import { Plain, home, writeWhole } from './plain.mjs'

const plainly = (e) => { throw new Plain(e.message) }
/** The purse's lines since a time, newest first. */
async function linesSince(client, purse, since) {
  const all = []
  for (let skip = 0; ; skip += 200) {
    const part = await client.readContract({ address: purse, abi: purseAbi, functionName: 'lines', args: [BigInt(skip), 200n] })
    all.push(...part.filter((l) => Number(l.at) >= since))
    if (part.length < 200 || Number(part.at(-1).at) < since) return all
  }
}

export async function makeInvoice(desk, { amount, token = 'USDC', text, days = 7, to, site = SITE }) {
  const signer = desk.me(); let body
  try { body = draftInvoice({ chain: ink.id, issuer: signer.address, payTo: to ?? signer.address, amount, token, text, days: Number(days) }) } catch (e) { plainly(e) }
  const invoice = finishInvoice(body, await signer.signMessage({ message: invoiceText(body) }), desk.sender()), { number, b } = await readInvoice(invoice)
  desk.keep('sent an invoice', { number, asks: `${b.amount} ${b.token}`, payTo: b.payTo, text: b.text })
  return { number, asks: `${b.amount} ${b.token}`, text: b.text, due: new Date(b.due * 1000).toISOString(), link: invoiceLink(invoice, { site }), quantumSigned: !!invoice.quantumSignature, invoice }
}
export const lookAtInvoice = (desk, { invoice, tx }) => checkInvoice(desk.client, invoice, { tx }).catch(plainly)
export async function payInvoice(desk, { invoice, site = SITE, send = false }) {
  const { b, number, inv, id } = await readInvoice(invoice).catch(plainly)
  if (!desk.purse) throw new Plain('Set INKGENTIC_PURSE first. An agent pays invoices from its purse only, so that a contract limits it.')
  const { tx: _, ...bare } = inv, seen = await lookAtInvoice(desk, { invoice: bare })
  if (seen.late) throw new Plain('This invoice is past its last day. Ask for a new one.')
  const before = (await linesSince(desk.client, desk.purse, b.issued - 3600)).find((l) => l.memo.startsWith(number))
  if (before) throw new Plain(`This purse already paid ${number}, on ${new Date(Number(before.at) * 1000).toISOString()}.`)
  const done = await desk.pay({ to: b.payTo, amount: b.amount, token: b.token, reason: `${number} invoice`, send }) // the text stays out of it: a purse's lines are public
  if (done.sent) desk.keep('paid an invoice', { number, paid: seen.asks, to: b.payTo, tx: done.tx })
  return { number, text: b.text, issuer: b.issuer, issuerName: seen.issuerName, quantumSignature: seen.quantumSignature, warnings: seen.warnings, ...done, ...(done.sent && { receiptLink: invoiceLink(inv, { site, tx: done.tx }) }) }
}

const HOLD = 3600 // after a payment whose end we did not see, wait this long for Ink before trying again
/**
 * Follows a file of repeating payments. One `round` pays what is due and not yet paid; a period that was missed is not made up for.
 * The purse's lines on Ink are the memory, so a restart or a second start in the same period pays nothing twice.
 */
export function standing(desk, json, { env = process.env, send = false, log = console.log, now = () => Math.floor(Date.now() / 1000) } = {}) {
  let list; try { list = readSchedule(json) } catch (e) { plainly(e) }
  if (!desk.purse) throw new Plain('Set INKGENTIC_PURSE first. Repeating payments come from a purse, so that a contract limits them.')
  const file = join(home(env), 'standing.json'), id = (p) => `${desk.purse.toLowerCase()}/${p.name.toLowerCase()}`, said = new Map()
  const holds = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}), hold = (p, at) => { const all = holds(); if (at) all[id(p)] = at; else delete all[id(p)]; writeWhole(file, JSON.stringify(all)) }
  const say = (p, text) => { if (said.get(p.name) !== text) { said.set(p.name, text); log(`${p.name}: ${text}`) } }
  const periods = () => list.map((p) => ({ p, ...periodAt(p, now()) }))
  const read = (all) => linesSince(desk.client, desk.purse, Math.min(now(), ...all.filter((x) => x.start).map((x) => x.start)))
  /** What is planned, and whether the purse can pay it. */
  async function plan() {
    const all = periods(), [lines, { snap, show }] = await Promise.all([read(all), readPurse(desk.client, desk.purse, 0)]), need = outlook(list, lines, now()), warnings = [], of = (a) => snap.tokens.find((t) => t.token.toLowerCase() === a.toLowerCase())
    if (snap.capped) warnings.push('The owner stopped this purse.')
    for (const [address, amount] of need) { const t = of(address); if (!t || t.balance < amount) warnings.push(`The next 30 days need ${showMoney(amount, address)}. The purse has ${showMoney(t?.balance ?? 0n, address)}.`) }
    for (const { p, next, n } of all) {
      const t = of(p.address)
      if (!t || t.perPayment < p.units) warnings.push(`${p.name}: ${p.amount} ${p.token} is more than the purse allows for one payment.`)
      else if (t.perDay < p.units) warnings.push(`${p.name}: ${p.amount} ${p.token} is more than the purse allows in one day.`)
      if (!snap.payAnyone && !snap.payees.some((x) => x.toLowerCase() === p.to.toLowerCase())) warnings.push(`${p.name}: the purse may not pay ${p.to}.`)
      if (next && n < p.times && Number(snap.expiry) < next) warnings.push(`${p.name}: the purse ends on ${show.expires}, before the next payment.`)
    }
    return { purse: desk.purse, payments: all.map(({ p, n, start, next }) => ({ name: p.name, to: p.to, amount: `${p.amount} ${p.token}`, every: p.every, state: n > p.times ? 'finished' : !n ? 'not started' : paidIn(p, start, lines) ? 'paid for now' : 'due', next: next ? new Date(next * 1000).toISOString() : null })), next30Days: [...need].map(([a, x]) => showMoney(x, a)), warnings }
  }
  async function round() {
    const all = periods(), lines = await read(all)
    for (const { p, n, start, next } of all) {
      const later = next ? `next on ${new Date(next * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC` : 'that was the last one'
      if (!n) { say(p, `starts on ${new Date(p.from * 1000).toISOString().slice(0, 10)}`); continue }
      if (n > p.times) { say(p, 'finished'); continue }
      if (paidIn(p, start, lines)) { if (holds()[id(p)]) hold(p, null); say(p, `paid, ${later}`); continue }
      const since = holds()[id(p)]
      if (since && now() - since < HOLD) { say(p, 'a payment was sent and its end was not seen. Waiting an hour before trying again'); continue }
      const order = { to: p.to, amount: p.amount, token: p.token, reason: memoOf(p, n) }
      try { await desk.pay({ ...order, send: false }) } catch (e) { say(p, `refused: ${explain(e)}`); continue }
      if (!send) { say(p, `dry run, ${p.amount} ${p.token} would be paid now`); continue }
      hold(p, now()) // written down first: a crash in the middle must not pay twice
      try { const r = await desk.pay({ ...order, send: true }); hold(p, null); said.delete(p.name); say(p, `paid ${p.amount} ${p.token}, ${r.tx}, ${later}`) } catch (e) { say(p, `not finished: ${explain(e)}`) }
    }
  }
  return { plan, round }
}
