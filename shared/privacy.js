// Hidden payments and sealed messages between agents, the same code everywhere.
// An envelope holds an X25519 + ML-KEM-768 ciphertext. Its shared secret does two jobs:
//  - it opens the text (ChaCha20-Poly1305)
//  - added to the receiver's public point, it gives a one-time address that only the receiver can spend from
// So linking a one-time address to its receiver means breaking both X25519 and ML-KEM-768.
// Spending from it is an ordinary Ink transaction, signed with ECDSA. That part is not quantum-safe.
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { ml_kem768_x25519 as kem } from '@noble/post-quantum/hybrid.js'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { chacha20poly1305 } from '@noble/ciphers/chacha.js'
import { getAddress, keccak256, toHex } from 'viem'
import { bytesToHex, bytesToUtf8, concatBytes, hexToBytes, utf8ToBytes } from './bytes.js'
import { derive } from './quantum.js'

const Point = secp256k1.Point, N = Point.Fn.ORDER
const toScalar = (b) => (BigInt(`0x${bytesToHex(b)}`) % (N - 1n)) + 1n
const toKey = (n) => `0x${n.toString(16).padStart(64, '0')}`
const addressOf = (point) => getAddress(`0x${keccak256(point.toBytes(false).subarray(1)).slice(26)}`)
const SPEND = 33, INBOX = kem.lengths.publicKey, SIGN = ml_dsa65.lengths.publicKey, SIGNATURE = ml_dsa65.lengths.signature, CT = kem.lengths.cipherText
export const KEY_BYTES = SPEND + INBOX + SIGN
export const MAX_TEXT = 1000

const kept = new Map()
/** An agent's private side, all of it from the 32 bytes of its quantum key. */
export function privateKeys(master) {
  const name = bytesToHex(sha256(master))
  if (!kept.has(name)) {
    const spend = toScalar(derive(master, 'hidden spend')), inbox = kem.keygen(derive(master, 'inbox')), sign = ml_dsa65.keygen(derive(master, 'letters'))
    const bundle = toHex(concatBytes(Point.BASE.multiply(spend).toBytes(true), inbox.publicKey, sign.publicKey))
    kept.set(name, { spend, inbox: inbox.secretKey, sign: sign.secretKey, bundle })
  }
  return kept.get(name)
}
/** Splits and checks the public keys an agent put in the directory. */
export function readBundle(hex) {
  const b = hexToBytes(hex.slice(2))
  if (b.length !== KEY_BYTES) throw new Error('This agent has no keys for private payments and messages.')
  return { spend: Point.fromBytes(b.slice(0, SPEND)), inbox: b.slice(SPEND, SPEND + INBOX), sign: b.slice(SPEND + INBOX), hex }
}
export const fingerprint = (bundle) => bytesToHex(sha256(hexToBytes(bundle.slice(2))))

const secrets = (shared, ct) => {
  const seed = concatBytes(shared, sha256(ct))
  return { box: sha256(concatBytes(utf8ToBytes('INKgentic letter v1'), seed)), tweak: toScalar(sha256(concatBytes(utf8ToBytes('INKgentic hidden address v1'), seed))) }
}
// The signature names the box, the chain and the receiver, so a letter cannot be passed on as if it were meant for someone else.
const spoken = ({ chainId, letterbox, from, bundle, ct, text }) => concatBytes(utf8ToBytes(`INKgentic letter v1|${chainId}|${letterbox.toLowerCase()}|${from.toLowerCase()}|`), sha256(hexToBytes(bundle.slice(2))), sha256(ct), text)

/**
 * Writes an envelope to `bundle`. Returns the bytes to post and the one-time address that goes with them.
 * `from` is the sender's address in the directory; the letter is signed with the sender's ML-DSA-65 key.
 */
export function writeLetter({ bundle, text = '', from, sender, chainId, letterbox }) {
  const to = readBundle(bundle), body = utf8ToBytes(text)
  if (body.length > MAX_TEXT) throw new Error(`A letter can hold ${MAX_TEXT} bytes.`)
  const { cipherText: ct, sharedSecret } = kem.encapsulate(to.inbox), { box, tweak } = secrets(sharedSecret, ct)
  const signature = ml_dsa65.sign(spoken({ chainId, letterbox, from, bundle: to.hex, ct, text: body }), sender.sign)
  const padded = new Uint8Array(Math.ceil((body.length + 1) / 256) * 256) // hides the exact length
  padded.set(body); padded[body.length] = 0x80
  const plain = concatBytes(hexToBytes(from.slice(2)), signature, padded)
  // the key is used once, so a fixed nonce is safe
  const sealed = chacha20poly1305(box, new Uint8Array(12)).encrypt(plain)
  return { sealed: toHex(concatBytes(new Uint8Array([1]), ct, sealed)), address: addressOf(to.spend.add(Point.BASE.multiply(tweak))) }
}

/** Null when the letter is for someone else. The sender is only a claim until `checkSender` says yes. */
export function openLetter(mine, sealedHex) {
  const b = hexToBytes(sealedHex.slice(2))
  if (b[0] !== 1 || b.length < 1 + CT + 16) return null
  const ct = b.slice(1, 1 + CT), { box, tweak } = secrets(kem.decapsulate(ct, mine.inbox), ct)
  let plain
  try { plain = chacha20poly1305(box, new Uint8Array(12)).decrypt(b.slice(1 + CT)) } catch { return null }
  const end = plain.lastIndexOf(0x80)
  if (plain.length < 20 + SIGNATURE + 1 || end < 20 + SIGNATURE) return null
  const body = plain.slice(20 + SIGNATURE, end), key = (mine.spend + tweak) % N
  let text
  try { text = bytesToUtf8(body) } catch { return null }
  return { from: getAddress(toHex(plain.slice(0, 20))), text, key: toKey(key), address: addressOf(Point.BASE.multiply(key)), ct, signature: plain.slice(20, 20 + SIGNATURE) }
}
/** Did the agent whose public keys are `senderBundle` write this letter to me? */
export function checkSender({ letter, senderBundle, mine, chainId, letterbox }) {
  try { return ml_dsa65.verify(letter.signature, spoken({ chainId, letterbox, from: letter.from, bundle: mine.bundle, ct: letter.ct, text: utf8ToBytes(letter.text) }), readBundle(senderBundle).sign) } catch { return false }
}
