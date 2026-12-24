import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { listKey, verifyList } from '../shared/listing.js'
import { signedCoins } from '../agent/core.mjs'
const seed = 'ab'.repeat(32), key = listKey(seed), base = 'http://127.0.0.1:8617'
let p
before(async () => {
  p = spawn(process.execPath, ['server/index.mjs'], { stdio: 'ignore', env: { ...process.env, PORT: '8617', HOST: '127.0.0.1', INKGENTIC_SIGN_SEED: seed, INKGENTIC_HUB: '' } })
  for (let i = 0; i < 60; i++) { if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) return; await new Promise((r) => setTimeout(r, 100)) }
})
after(() => p.kill())
test('the live coin list carries a valid ML-DSA-65 signature, and a pinned key is enforced', async () => {
  const r = await signedCoins(base, key.fingerprint)
  assert.ok(r.coins.length > 50); assert.ok(r.coins.every((c) => c.launchId > 0)); assert.equal(r.pinned, true)
  await assert.rejects(signedCoins(base, '00'.repeat(32)), /another key/)
})
test('a changed list or signature fails', () => {
  const body = '{"coins":[]}', signature = key.sign(body)
  assert.equal(verifyList({ body, signature, publicKey: key.publicKey }), key.fingerprint)
  assert.equal(verifyList({ body: body + ' ', signature, publicKey: key.publicKey }), null)
  assert.equal(verifyList({ body, signature: '00' + signature.slice(2), publicKey: key.publicKey }), null)
  assert.equal(verifyList({ body, signature: 'zz', publicKey: key.publicKey }), null)
})
