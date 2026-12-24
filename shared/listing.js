// ML-DSA-65 (FIPS 204) signatures over text: the site's coin list, and the watcher's messages to a webhook.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes, utf8ToBytes } from './bytes.js'
const LIST = utf8ToBytes('INKgentic coin list v1'), ALERT = utf8ToBytes('INKgentic alert v1')
const keyOf = (seedHex, context, name) => {
  if (!/^[0-9a-f]{64}$/i.test(seedHex)) throw new Error(`${name} must have 64 hex characters.`)
  const { publicKey, secretKey } = ml_dsa65.keygen(hexToBytes(seedHex.toLowerCase()))
  return { publicKey: bytesToHex(publicKey), fingerprint: bytesToHex(sha256(publicKey)), sign: (body) => bytesToHex(ml_dsa65.sign(utf8ToBytes(body), secretKey, { context })) }
}
const check = ({ body, signature, publicKey }, context) => {
  try {
    const pk = hexToBytes(publicKey)
    return ml_dsa65.verify(hexToBytes(signature), utf8ToBytes(body), pk, { context }) ? bytesToHex(sha256(pk)) : null
  } catch { return null }
}
export const listKey = (seedHex) => keyOf(seedHex, LIST, 'INKGENTIC_SIGN_SEED')
export const alertKey = (seedHex) => keyOf(seedHex, ALERT, 'INKGENTIC_ALERT_SEED')
/** The fingerprint of the key that signed `body`, or null. */
export const verifyList = (x) => check(x, LIST)
/** For whoever receives the watcher's webhook: `body` is the raw request text. */
export const verifyAlert = (x) => check(x, ALERT)
