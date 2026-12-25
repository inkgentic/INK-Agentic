// Sealed receipts. An agent keeps a private list of what it did and said. Now and then it writes one hash of the
// new entries to Ink. Later it can show a single entry and prove that it was in that seal, without showing the others.
// Everything here but `checkProof` is pure. SHA-256 tree as in RFC 9162; the seal is an ordinary transaction from the agent to itself.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { getAddress, isAddress } from 'viem'
import { AGENTS, directoryAbi } from './agents.js'
import { bytesToHex, concatBytes, hexToBytes, randomBytes, utf8ToBytes } from './bytes.js'
import { fingerprint, readBundle } from './privacy.js'

export const MOST = 10_000
const MAGIC = 'INKgentic seal v1', CONTEXT = utf8ToBytes('INKgentic proof v1')
const leaf = (text) => sha256(concatBytes(new Uint8Array([0]), utf8ToBytes(text))), node = (a, b) => sha256(concatBytes(new Uint8Array([1]), a, b))
const half = (n) => { let k = 1; while (k * 2 < n) k *= 2; return k }
const top = (l) => (l.length === 1 ? l[0] : node(top(l.slice(0, half(l.length))), top(l.slice(half(l.length)))))
const way = (l, i) => { if (l.length === 1) return []; const k = half(l.length); return i < k ? [...way(l.slice(0, k), i), top(l.slice(k))] : [...way(l.slice(k), i - k), top(l.slice(0, k))] }
const climb = (h, i, n, path) => { if (n === 1) { if (path.length) throw new Error(); return h } const k = half(n), side = path.at(-1), rest = path.slice(0, -1); if (!side) throw new Error(); return i < k ? node(climb(h, i, k, rest), side) : node(side, climb(h, i - k, n - k, rest)) }

/** One entry as text. The random salt keeps others from guessing an entry that was never shown. */
export const writeReceipt = (kind, data, at = Date.now()) => JSON.stringify({ at: new Date(at).toISOString(), kind, ...data, salt: bytesToHex(randomBytes(16)) })
export const rootOf = (texts) => { if (!texts.length || texts.length > MOST) throw new Error(`A seal covers 1 to ${MOST} receipts.`); return bytesToHex(top(texts.map(leaf))) }
export const pathOf = (texts, i) => way(texts.map(leaf), i).map(bytesToHex)
/** What the sealing transaction carries: the name, how many receipts, and the root. */
export const sealData = (root, count) => `0x${bytesToHex(utf8ToBytes(MAGIC))}${count.toString(16).padStart(8, '0')}${root}`
const spoken = (p, root) => utf8ToBytes([p.chain, p.agent.toLowerCase(), p.seal.toLowerCase(), root, p.index, p.count, bytesToHex(leaf(p.receipt))].join('|'))

/** `texts` are all the receipts of one seal. `sender` signs the proof with the agent's ML-DSA-65 key, if there is one. */
export function makeProof({ texts, index, agent, seal, chain, sender }) {
  const root = rootOf(texts), p = { what: 'INKgentic proof', v: 1, chain, agent: getAddress(agent), seal, index, count: texts.length, receipt: texts[index], path: pathOf(texts, index) }
  return sender ? { ...p, signature: bytesToHex(ml_dsa65.sign(spoken(p, root), sender.sign, { context: CONTEXT })) } : p
}
/** The root a proof leads to, or an error in plain words. Says nothing yet about Ink. */
export function readProof(json) {
  const p = typeof json === 'string' ? (() => { if (json.length > 100_000) throw new Error('This is too large for a proof.'); try { return JSON.parse(json) } catch { throw new Error('This is not a proof. Paste the whole file, from { to }.') } })() : json
  const whole = (x, max) => Number.isInteger(x) && x >= 0 && x <= max
  if (p?.what !== 'INKgentic proof' || p.v !== 1 || !isAddress(p.agent ?? '') || !/^0x[0-9a-f]{64}$/i.test(p.seal ?? '') || !whole(p.count, MOST) || !p.count || !whole(p.index, p.count - 1) || typeof p.receipt !== 'string' || p.receipt.length > 50_000 || !Array.isArray(p.path) || p.path.length > 14 || !p.path.every((x) => /^[0-9a-f]{64}$/.test(x)) || !(p.signature === undefined || /^[0-9a-f]{6618}$/.test(p.signature))) throw new Error('This is not a proof, or a part of it is missing.')
  let receipt, root
  try { const { salt, ...r } = JSON.parse(p.receipt); if (typeof salt !== 'string') throw 0; receipt = r } catch { throw new Error('The receipt in this proof cannot be read.') }
  try { root = bytesToHex(climb(leaf(p.receipt), p.index, p.count, p.path.map(hexToBytes))) } catch { throw new Error('The path in this proof does not fit its size.') }
  return { p, root, receipt }
}
/** Checks a proof against Ink. Throws in plain words when it is wrong. */
export async function checkProof(client, json) {
  const { p, root, receipt } = readProof(json), chain = client.chain.id
  if (p.chain !== chain) throw new Error('This proof is for another chain.')
  const [t, done] = await Promise.all([client.getTransaction({ hash: p.seal }), client.getTransactionReceipt({ hash: p.seal })]).catch((e) => { throw new Error(/could not be found/i.test(e.message) ? 'Ink does not know the seal this proof names.' : 'Ink did not answer. Try again.') })
  if (done.status !== 'success' || t.from.toLowerCase() !== p.agent.toLowerCase() || t.to?.toLowerCase() !== p.agent.toLowerCase()) throw new Error('This agent did not make the seal this proof names.')
  if (t.input.toLowerCase() !== sealData(root, p.count)) throw new Error('This receipt is not in the seal. It was changed, or it belongs to another one.')
  const [block, entry] = await Promise.all([client.getBlock({ blockNumber: done.blockNumber }), p.signature ? client.readContract({ address: AGENTS.directory, abi: directoryAbi, functionName: 'entryOf', args: [getAddress(p.agent)] }).catch(() => null) : null])
  const keys = entry?.[1] && entry[1] !== '0x' ? entry[1] : null
  let signed = p.signature ? 'unknown' : 'none' // unknown: the agent has no public keys in the directory
  if (keys) {
    try { if (!ml_dsa65.verify(hexToBytes(p.signature), spoken(p, root), readBundle(keys).sign, { context: CONTEXT })) throw 0 } catch { throw new Error('The ML-DSA-65 signature does not fit the agent’s keys in the directory. It may have changed its keys since.') }
    signed = 'valid'
  }
  return { ok: true, agent: getAddress(p.agent), existedBefore: new Date(Number(block.timestamp) * 1000).toISOString(), seal: p.seal, number: p.index + 1, of: p.count, quantumSignature: signed, ...(keys && { key: fingerprint(keys) }), receipt, note: 'Proves that the agent held this text at that time. It does not prove that the text is true, or that there are no other receipts.' }
}
