import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { hexToBytes, bytesToHex, randomBytes } from '../shared/bytes.js'
import { lmsKey, lmsVerify, toCode, fromCode, toCard, fromCard, seal, unseal, readerKey, NO_KEY } from '../shared/quantum.js'
import { checkAbi } from '../shared/ink.js'
import { checkBytecode } from '../shared/check-bytecode.js'
import { fork, account } from '../scripts/fork.mjs'
const v = JSON.parse(readFileSync(new URL('rfc8554.json', import.meta.url))), b = hexToBytes
let f, key
const onChain = (id, root, message, sig) => f.client.readContract({ code: checkBytecode, abi: checkAbi, functionName: 'verify', args: [`0x${bytesToHex(id)}`, `0x${bytesToHex(root)}`, `0x${bytesToHex(message)}`, `0x${bytesToHex(sig)}`] })
before(async () => { [f, key] = await Promise.all([fork(8615), lmsKey(b(v.id), b(v.seed))]) })
after(() => f.stop())
test('RFC 8554 test case 2: same key, same signature, accepted by JS and by the contract', async () => {
  assert.equal(bytesToHex(key.root), v.root)
  assert.equal(bytesToHex(key.sign(3, b(v.message), b(v.sig.slice(16, 80)))), v.sig)
  assert.equal(lmsVerify(b(v.id), b(v.root), b(v.message), b(v.sig)), true)
  assert.equal(await onChain(b(v.id), b(v.root), b(v.message), b(v.sig)), true)
})
test('JS and the contract agree on 12 random leaves, and both refuse any change', async () => {
  await Promise.all([0, 1023, ...Array.from({ length: 10 }, () => Math.floor(Math.random() * 1024))].map(async (q) => {
    const m = randomBytes(32), sig = key.sign(q, m)
    assert.equal(lmsVerify(key.id, key.root, m, sig), true); assert.equal(await onChain(key.id, key.root, m, sig), true)
    const where = Math.floor(Math.random() * sig.length), bad = sig.slice(); bad[where] ^= 1 << (q % 8)
    assert.equal(lmsVerify(key.id, key.root, m, bad), false, `byte ${where}`); assert.equal(await onChain(key.id, key.root, m, bad), false, `byte ${where}`)
    const other = m.slice(); other[q % 32] ^= 1
    assert.equal(await onChain(key.id, key.root, other, sig), false)
  }))
  const m = randomBytes(32), sig = key.sign(9, m)
  assert.equal(await onChain(randomBytes(16), key.root, m, sig), false)
  assert.equal(await onChain(key.id, key.root, m, sig.slice(0, -1)), false)
  assert.throws(() => key.sign(1024, m), /1,024/)
})
test('codes and cards survive a round trip and catch typing mistakes', () => {
  const master = randomBytes(32), code = toCode(master)
  assert.deepEqual(fromCode(code.toLowerCase().replaceAll('-', ' ')), master)
  const wrong = (code[0] === '0' ? '1' : '0') + code.slice(1)
  assert.throws(() => fromCode(wrong), /typing mistake/); assert.throws(() => fromCode('abc'), /9 groups/)
  const card = toCard(account(1).address, key)
  assert.equal(fromCard(card).address, account(1).address); assert.equal(fromCard(card).key.root, `0x${v.root}`)
  assert.equal(fromCard(card.slice(0, -1) + (card.endsWith('0') ? '1' : '0')), null)
  assert.deepEqual(fromCard(account(1).address).key, NO_KEY)
})
test('a sealed note opens only with the right code, on the right pen', () => {
  const master = randomBytes(32), pen = account(3).address, text = 'Résumé: sold early, I doubt the team.'
  const box = seal(readerKey(master), pen, text)
  assert.equal(unseal(master, pen, box), text)
  assert.throws(() => unseal(randomBytes(32), pen, box), /does not open/)
  assert.throws(() => unseal(master, account(4).address, box), /does not open/)
  assert.throws(() => unseal(master, pen, box.slice(0, -2) + (box.endsWith('00') ? '01' : '00')), /does not open/)
  assert.throws(() => seal(readerKey(master), pen, 'x'.repeat(801)), /800/)
})
