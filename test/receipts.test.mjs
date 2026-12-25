// The parts that need no chain: the hash tree, proofs, an agent's background, and which shops may be asked.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MONEY } from '../shared/agents.js'
import { judgeJobs } from '../shared/background.js'
import { makeProof, pathOf, readProof, rootOf, sealData, writeReceipt } from '../shared/receipts.js'
import { receiptBook } from '../agent/receipts.mjs'
import { shopList } from '../agent/market.mjs'
const agent = `0x${'a1'.repeat(20)}`, seal = `0x${'5e'.repeat(32)}`, chain = 57073
test('every receipt of a seal of any size proves itself, and a changed one does not', () => {
  for (let n = 1; n <= 20; n++) {
    const texts = Array.from({ length: n }, (_, i) => writeReceipt('note', { text: `line ${i}` })), root = rootOf(texts)
    for (let i = 0; i < n; i++) {
      const p = makeProof({ texts, index: i, agent, seal, chain }), r = readProof(JSON.stringify(p)); assert.equal(r.root, root); assert.equal(r.receipt.text, `line ${i}`); assert.equal('salt' in r.receipt, false)
      assert.notEqual(readProof({ ...p, receipt: p.receipt.replace('line', 'Line') }).root, root)
      if (n > 1) { let other = null; try { other = readProof({ ...p, index: (i + 1) % n }).root } catch {} assert.notEqual(other, root, 'the place in the seal cannot be changed') }
      assert.throws(() => readProof({ ...p, path: [...p.path, '00'.repeat(32)] }), /does not fit/)
    }
  }
  // two leaves may not pass for one: leaves and inner nodes are hashed differently
  assert.notEqual(rootOf(['a', 'b']), rootOf(['b', 'a'])); assert.equal(pathOf(['a'], 0).length, 0); assert.throws(() => rootOf([]), /1 to/)
  assert.equal(sealData('ab'.repeat(32), 3).slice(-72), `00000003${'ab'.repeat(32)}`)
  assert.notEqual(writeReceipt('note', { text: 'same' }, 1), writeReceipt('note', { text: 'same' }, 1), 'a salt, so that nobody can guess a hidden receipt')
})
test('nonsense is not a proof', () => {
  const p = makeProof({ texts: [writeReceipt('note', { text: 'x' })], index: 0, agent, seal, chain })
  for (const bad of ['', '[]', 'null', '{}', { ...p, v: 2 }, { ...p, count: 0 }, { ...p, index: 1 }, { ...p, count: 1.5 }, { ...p, count: 1e9 }, { ...p, seal: '0x1' }, { ...p, path: ['zz'] }, { ...p, path: null }, { ...p, signature: '00' }, { ...p, receipt: 'plain' }, { ...p, receipt: 'null' }]) assert.throws(() => readProof(bad), /proof/i)
})
test('the book seals only what is new, notices a changed file, and survives half a line', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ink-book-')); let n = 0
  const book = receiptBook({ env: { INKGENTIC_HOME: dir }, agent, chain, sealer: async (data, send) => (send ? { sent: true, tx: `0x${String(++n).padStart(64, '0')}`, data } : { sent: false }) })
  try {
    await assert.rejects(book.seal(), /nothing new/); book.note('one'); book.note('two'); assert.throws(() => book.note(''), /1 to 4,000/)
    assert.equal((await book.seal()).sent, false); assert.throws(() => book.prove(1), /not sealed yet/)
    assert.equal((await book.seal({ send: true })).numbers, '1 to 2'); await assert.rejects(book.seal({ send: true }), /nothing new/)
    book.note('three'); assert.equal((await book.seal({ send: true })).numbers, '3 to 3'); assert.equal(readProof(book.prove(2)).receipt.text, 'two'); assert.equal(book.prove(3).count, 1); assert.throws(() => book.prove(9), /no receipt 9/); assert.throws(() => book.prove('x'), /no receipt/)
    assert.deepEqual(book.list().map((r) => r.text), ['three', 'two', 'one'])
    const file = join(dir, readdirSync(dir).find((f) => f.startsWith('receipts')))
    appendFileSync(file, '{"half":'); book.note('after a crash'); assert.equal(book.list()[0].text, 'after a crash'); assert.equal(book.list()[1].kind, 'damaged'); assert.equal(readProof(book.prove(1)).receipt.text, 'one')
    writeFileSync(file, readFileSync(file, 'utf8').replace('"one"', '"won"')); assert.throws(() => book.prove(2), /were changed/); assert.equal(readProof(book.prove(3)).receipt.text, 'three')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
test('a background counts other people’s jobs, not the ones an agent gave itself', () => {
  const [me, purse, a, b] = ['11', '22', '33', '44'].map((x) => `0x${x.repeat(20)}`), usdc = MONEY.USDC.address, job = (client, worker, state, deliveredAt = 1n) => ({ client, worker, state, deliveredAt, token: usdc, amount: 2_000_000n })
  const r = judgeJobs(me, [job(a, me, 2), job(a, me, 2), job(b, me, 3), job(b, me, 3, 0n), job(b, me, 0, 0n), job(purse, me, 2), job(purse, a, 3), job(purse, b, 2)], { [purse]: ['0x99', me, purse] })
  assert.deepEqual(r.asWorker, { jobs: 5, paid: 2, earned: ['4 USDC'], refusedAfterDelivery: 1, neverDelivered: 1, running: 1, clientsWhoPaid: 1 })
  assert.deepEqual(r.asClient, { jobs: 2, paid: 1, tookBackAfterDelivery: 1, workers: 2 }); assert.equal(r.hiredItself, 1)
})
test('only ordinary public shops are asked', () => {
  assert.equal(shopList('https://ada.example.com/x?y=1').href, 'https://ada.example.com/.well-known/x402')
  for (const no of [null, '', 'ada', 'http://ada.example.com', 'https://localhost', 'https://127.0.0.1', 'https://2130706433', 'https://0x7f000001', 'https://[::1]', 'https://10.0.0.5', 'https://router.local', 'https://db.internal.', 'https://a.com:8080', 'https://me:pw@a.com', 'file:///etc/passwd']) assert.equal(shopList(no), null, String(no))
  assert.equal(shopList('http://127.0.0.1:99', true).port, '99'); assert.equal(shopList('http://192.168.0.1', true), null)
})
