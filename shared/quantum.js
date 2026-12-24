// Quantum-safe parts, the same code in the browser, the server and the agent.
//  - LMS signatures (RFC 8554, SHA-256, 1,024 per key): checked inside the pen contract
//  - X25519 with ML-KEM-768 (FIPS 203): sealed notes
//  - ML-DSA-65 (FIPS 204): the site's signed coin list
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, concatBytes, hexToBytes, randomBytes, utf8ToBytes, bytesToUtf8 } from './bytes.js'
import { ml_kem768_x25519 as kem } from '@noble/post-quantum/hybrid.js'
import { chacha20poly1305 } from '@noble/ciphers/chacha.js'
import { encodeAbiParameters, getAddress, isAddress, keccak256, toHex } from 'viem'

// ───────── LMS_SHA256_M32_H10 / LMOTS_SHA256_N32_W4 ─────────
export const LEAVES = 1024
const CHAINS = 67
const u32 = (n) => new Uint8Array([n >>> 24, n >>> 16, n >>> 8, n])
const u16 = (n) => new Uint8Array([n >>> 8, n])

function chain(id, q, i, from, to, value) {
  const b = new Uint8Array(55)
  b.set(id); b.set(u32(q), 16); b.set(u16(i), 20); b.set(value, 23)
  for (let j = from; j < to; j++) { b[22] = j; b.set(sha256(b), 23) }
  return b.slice(23)
}
const secret = (id, seed, q, i) => sha256(concatBytes(id, u32(q), u16(i), new Uint8Array([0xff]), seed)) // RFC appendix A
const leafHash = (id, q, ends) => sha256(concatBytes(id, u32(LEAVES + q), u16(0x8282), sha256(concatBytes(id, u32(q), u16(0x8080), ...ends))))
const parent = (id, node, left, right) => sha256(concatBytes(id, u32(node), u16(0x8383), left, right))
function digits(id, q, c, message) {
  const h = sha256(concatBytes(id, u32(q), u16(0x8181), c, message)), out = []
  for (const b of h) out.push(b >> 4, b & 15)
  const sum = out.reduce((t, d) => t + 15 - d, 0) << 4
  return [...out, (sum >> 12) & 15, (sum >> 8) & 15, (sum >> 4) & 15]
}

/** Builds the whole key: about a million SHA-256 calls, so it lets the page breathe in between. */
export async function lmsKey(id, seed) {
  const nodes = new Array(2 * LEAVES)
  for (let q = 0; q < LEAVES; q++) {
    nodes[LEAVES + q] = leafHash(id, q, Array.from({ length: CHAINS }, (_, i) => chain(id, q, i, 0, 15, secret(id, seed, q, i))))
    if (q % 32 === 31) await new Promise((r) => setTimeout(r))
  }
  for (let n = LEAVES - 1; n > 0; n--) nodes[n] = parent(id, n, nodes[2 * n], nodes[2 * n + 1])
  return {
    id, root: nodes[1],
    /** Never call this twice with the same leaf and another message. */
    sign(q, message, c = randomBytes(32)) {
      if (!(Number.isInteger(q) && q >= 0 && q < LEAVES)) throw new Error('This quantum key has used all its 1,024 signatures.')
      const path = []
      for (let n = LEAVES + q; n > 1; n >>= 1) path.push(nodes[n ^ 1])
      return concatBytes(u32(q), u32(3), c, ...digits(id, q, c, message).map((d, i) => chain(id, q, i, 0, d, secret(id, seed, q, i))), u32(6), ...path)
    },
  }
}
export function lmsVerify(id, root, message, sig) {
  if (sig.length !== 2508) return false
  const view = new DataView(sig.buffer, sig.byteOffset), q = view.getUint32(0)
  if (view.getUint32(4) !== 3 || view.getUint32(2184) !== 6 || q >= LEAVES) return false
  const at = (n) => sig.subarray(n, n + 32)
  let value = leafHash(id, q, digits(id, q, at(8), message).map((d, i) => chain(id, q, i, d, 15, at(40 + 32 * i))))
  for (let n = LEAVES + q, i = 0; n > 1; n >>= 1, i++) value = n & 1 ? parent(id, n >> 1, at(2188 + 32 * i), value) : parent(id, n >> 1, value, at(2188 + 32 * i))
  return bytesToHex(value) === bytesToHex(root)
}

// ───────── keys from one 32-byte secret ─────────
export const derive = (master, label, extra = new Uint8Array()) => sha256(concatBytes(utf8ToBytes(`INKgentic ${label} v1`), master, extra))
const made = new Map()
/** The id is public and random, so one secret can serve many pens without sharing leaves between keys. */
export function signingKey(master, id) {
  const name = bytesToHex(sha256(concatBytes(master, id)))
  if (!made.has(name)) made.set(name, lmsKey(id, derive(master, 'lms', id)))
  return made.get(name)
}
export const newId = () => randomBytes(16)
export const newMaster = () => randomBytes(32)
export const publicKey = (key) => ({ id: toHex(key.id), root: toHex(key.root) })
export const NO_KEY = { id: `0x${'0'.repeat(32)}`, root: `0x${'0'.repeat(64)}` }
export const hasKey = (k) => BigInt(k?.root ?? 0) !== 0n

const check4 = (b) => sha256(sha256(b)).subarray(0, 4)
/** The owner's recovery code: 32 secret bytes and a checksum, in groups that can be read aloud. */
export const toCode = (master) => bytesToHex(concatBytes(master, check4(master))).toUpperCase().match(/.{8}/g).join('-')
export function fromCode(code) {
  const hex = code.replace(/[^0-9a-fA-F]/g, '')
  if (hex.length !== 72) throw new Error('The recovery code has 9 groups of 8 characters.')
  const b = hexToBytes(hex), master = b.slice(0, 32)
  if (bytesToHex(check4(master)) !== bytesToHex(b.slice(32))) throw new Error('The recovery code has a typing mistake.')
  return master
}
/** What an agent hands to its owner: wallet address and quantum public key in one line. All of it is public. */
export function toCard(address, key) {
  const body = concatBytes(hexToBytes(address.slice(2)), key.id, key.root)
  return `ink-agent:${bytesToHex(concatBytes(body, check4(body)))}`
}
export function fromCard(text) {
  const t = text.trim()
  if (isAddress(t)) return { address: getAddress(t), key: NO_KEY }
  const m = /^ink-agent:([0-9a-f]{144})$/i.exec(t)
  if (!m) return null
  const b = hexToBytes(m[1]), body = b.slice(0, 68)
  if (bytesToHex(check4(body)) !== bytesToHex(b.slice(68))) return null
  return { address: getAddress(toHex(body.slice(0, 20))), key: { id: toHex(body.slice(20, 36)), root: toHex(body.slice(36)) } }
}

// ───────── what gets signed; must match the contract ─────────
const digest = (types, values) => hexToBytes(keccak256(encodeAbiParameters(types.map((type) => ({ type })), values)).slice(2))
export const tradeDigest = ({ chainId, pen, side, coin, amount, minOut, deadline, note, sealedNote }) =>
  digest(['string', 'uint256', 'address', 'uint256', 'address', 'uint256', 'uint256', 'uint256', 'bytes32', 'bytes32'],
    ['INKgentic trade v1', BigInt(chainId), pen, side === 'buy' ? 0n : 1n, coin, amount, minOut, deadline, keccak256(toHex(note)), keccak256(sealedNote)])
export const ownerDigest = ({ chainId, pen, data, deadline }) =>
  digest(['string', 'uint256', 'address', 'bytes32', 'uint256'], ['INKgentic owner v1', BigInt(chainId), pen, keccak256(data), deadline])

// ───────── sealed notes ─────────
export const MAX_PRIVATE = 800
const readerPair = (master) => kem.keygen(derive(master, 'reader'))
export const readerKey = (master) => toHex(readerPair(master).publicKey)
const noteKey = (shared, pen, ct) => sha256(concatBytes(utf8ToBytes('INKgentic note v1'), shared, hexToBytes(pen.slice(2)), sha256(ct)))
export function seal(readerPublic, pen, text) {
  const plain = utf8ToBytes(text)
  if (plain.length > MAX_PRIVATE) throw new Error(`A sealed note can hold ${MAX_PRIVATE} bytes.`)
  const padded = new Uint8Array(Math.ceil((plain.length + 2) / 128) * 128) // hides the exact length
  padded.set(u16(plain.length)); padded.set(plain, 2)
  const { cipherText, sharedSecret } = kem.encapsulate(hexToBytes(readerPublic.slice(2)))
  // the key is used once, so a fixed nonce is safe
  const box = chacha20poly1305(noteKey(sharedSecret, pen, cipherText), new Uint8Array(12)).encrypt(padded)
  return toHex(concatBytes(new Uint8Array([1]), cipherText, box))
}
export function unseal(master, pen, data) {
  const b = hexToBytes(data.slice(2)), cut = 1 + kem.lengths.cipherText
  if (b[0] !== 1) throw new Error('Unknown kind of sealed note.')
  const ct = b.slice(1, cut)
  try {
    const p = chacha20poly1305(noteKey(kem.decapsulate(ct, readerPair(master).secretKey), pen, ct), new Uint8Array(12)).decrypt(b.slice(cut))
    return bytesToUtf8(p.slice(2, 2 + ((p[0] << 8) | p[1])))
  } catch { throw new Error('This recovery code does not open the note.') }
}
/** Bytes a pen stored as contract code: one leading zero byte, then the data. */
export async function readStored(client, at) {
  const code = await client.getCode({ address: at })
  if (!code || code.length < 6) throw new Error('The stored bytes are missing.')
  return `0x${code.slice(4)}`
}
