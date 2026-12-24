export { bytesToHex, concatBytes, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js'
export const bytesToUtf8 = (b) => new TextDecoder('utf-8', { fatal: true }).decode(b)
