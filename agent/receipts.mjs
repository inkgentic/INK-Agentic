// The agent's own list of receipts, on this computer only, and the seals it made on Ink.
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { MOST, makeProof, rootOf, sealData, writeReceipt } from '../shared/receipts.js'
import { Plain, home, writeWhole } from './plain.mjs'

/** `sealer(data, send)` sends the seal; `sender` holds the ML-DSA key or is null. */
export function receiptBook({ env = process.env, agent, chain, sender = () => null, sealer }) {
  const file = (n) => join(home(env), `${n}-${agent.toLowerCase()}`), list = file('receipts'), sealsAt = file('seals')
  const texts = () => (existsSync(list) ? readFileSync(list, 'utf8').split('\n').filter(Boolean) : [])
  const seals = () => (existsSync(sealsAt) ? JSON.parse(readFileSync(sealsAt, 'utf8')) : [])
  const broken = () => { // a crash can leave half a line: never glue the next one to it
    if (!existsSync(list)) return false
    const fd = openSync(list, 'r'); try { const { size } = fstatSync(fd), b = Buffer.alloc(1); return size > 0 && readSync(fd, b, 0, 1, size - 1) === 1 && b[0] !== 10 } finally { closeSync(fd) }
  }
  const show = (text) => { try { const { salt, ...r } = JSON.parse(text); return r } catch { return { kind: 'damaged' } } }
  const sealOf = (i, all = seals()) => all.find((s) => i >= s.from && i < s.from + s.count)
  return {
    add(kind, data) { mkdirSync(dirname(list), { recursive: true }); appendFileSync(list, `${broken() ? '\n' : ''}${writeReceipt(kind, data)}\n`, { mode: 0o600 }) },
    note(text) { if (!text || Buffer.byteLength(text) > 4000) throw new Plain('A note has 1 to 4,000 bytes.'); this.add('note', { text }); return { number: texts().length, saved: true, note: 'Kept on this computer. Seal it to prove later that you wrote it now.' } },
    list(take = 50) { const all = seals(), t = texts(); return t.map((x, i) => ({ number: i + 1, ...show(x), seal: sealOf(i, all)?.tx ?? null })).slice(-take).reverse() },
    async seal({ send = false } = {}) {
      const done = seals(), last = done.at(-1), from = last ? last.from + last.count : 0, open = texts().slice(from, from + MOST)
      if (!open.length) throw new Plain('There is nothing new to seal.')
      const root = rootOf(open), r = await sealer(sealData(root, open.length), send)
      if (r.sent) writeWhole(sealsAt, JSON.stringify([...done, { tx: r.tx, from, count: open.length, root }]))
      return { receipts: open.length, numbers: `${from + 1} to ${from + open.length}`, root, public: 'Everyone sees this hash and how many receipts it covers, nothing else.', ...r }
    },
    prove(number) {
      const i = Number(number) - 1, t = texts()
      if (!Number.isInteger(i) || i < 0 || i >= t.length) throw new Plain(`There is no receipt ${number}.`)
      const s = sealOf(i)
      if (!s) throw new Plain(`Receipt ${number} is not sealed yet.`)
      const part = t.slice(s.from, s.from + s.count)
      if (part.length !== s.count || rootOf(part) !== s.root) throw new Plain('The receipts on this computer were changed after they were sealed, so nothing in that seal can be proved any more.')
      return makeProof({ texts: part, index: i - s.from, agent, seal: s.tx, chain, sender: sender() })
    },
  }
}
