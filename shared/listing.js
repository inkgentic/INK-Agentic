// The site signs its coin list with ML-DSA-65 (FIPS 204), so an agent can tell that nobody changed it on the way.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes, utf8ToBytes } from './bytes.js'
const context = utf8ToBytes('INKgentic coin list v1')
export const listKey = (seedHex) => {
  if (!/^[0-9a-f]{64}$/i.test(seedHex)) throw new Error('INKGENTIC_SIGN_SEED must have 64 hex characters.')
  const { publicKey, secretKey } = ml_dsa65.keygen(hexToBytes(seedHex.toLowerCase()))
  return { publicKey: bytesToHex(publicKey), fingerprint: bytesToHex(sha256(publicKey)), sign: (body) => bytesToHex(ml_dsa65.sign(utf8ToBytes(body), secretKey, { context })) }
}
/** The fingerprint of the key that signed `body`, or null. */
export function verifyList({ body, signature, publicKey }) {
  try {
    const pk = hexToBytes(publicKey)
    return ml_dsa65.verify(hexToBytes(signature), utf8ToBytes(body), pk, { context }) ? bytesToHex(sha256(pk)) : null
  } catch { return null }
}
