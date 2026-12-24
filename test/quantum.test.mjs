import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { toHex } from 'viem'
import { generatePrivateKey, privateKeyToAddress } from 'viem/accounts'
import { setup, eth } from './helpers.mjs'
import { COINS, account } from '../scripts/fork.mjs'
import { penAbi, quote, less, readLines, encodeOwnerCall, withoutWriterKey } from '../shared/ink.js'
import { newId, newMaster, ownerDigest, publicKey, readStored, readerKey, seal, signingKey, tradeDigest, unseal, NO_KEY } from '../shared/quantum.js'
let t, agent, owner, keys
const master = newMaster(), fresh = privateKeyToAddress(generatePrivateKey()), [HKT, FACTORY] = COINS.HKT
before(async () => {
  ;[t, agent, owner] = await Promise.all([setup(8616), signingKey(newMaster(), newId()), signingKey(master, newId())])
  keys = { writerKey: publicKey(agent), ownerKey: publicKey(owner), readerKey: readerKey(master) }
})
after(() => t.stop())
const open = () => t.open({}, ['HKT'], eth('1'), keys)
async function trade(pen, leaf, { side = 'buy', amount = eth('0.01'), note = 'why', sealedNote = '0x', key = agent, change = {} } = {}) {
  const launchId = (await t.snap(pen)).coins[0].launchId, minOut = less(await quote(t.client, { coin: HKT, factory: FACTORY, launchId, side, amount }), 3)
  const m = { chainId: 57073, pen, side, coin: HKT, amount, minOut, deadline: t.far, note, sealedNote }
  const sig = toHex(key.sign(leaf, tradeDigest(m))), s = { ...m, ...change }
  return () => t.call(t.writer, s.pen, s.side, [HKT, s.amount, s.minOut, s.deadline, s.note, s.sealedNote, sig])
}
const asOwner = (pen, leaf, fn, args, from = t.owner) => { const data = encodeOwnerCall(fn, args); return t.call(from, pen, 'asOwner', [data, t.far, toHex(owner.sign(leaf, ownerDigest({ chainId: 57073, pen, data, deadline: t.far })))]) }

test('the writer’s wallet key alone cannot trade', async () => {
  const pen = await open()
  await t.refuses(t.buy(pen, 'HKT', eth('0.01')), 'QuantumSignatureWrong')
  const go = await trade(pen, 0)
  const receipt = await go()
  console.log(`# buy with a quantum signature: ${receipt.gasUsed} gas`)
  assert.equal((await readLines(t.client, pen))[0].quantum, true); assert.equal((await t.snap(pen)).writerKey.next, 1)
  await t.refuses(go(), 'QuantumLeafSpent')
})
test('a signature fits one trade on one pen only', async () => {
  const pen = await open(), other = await open()
  for (const change of [{ amount: eth('0.011') }, { minOut: 1n }, { deadline: t.far - 1n }, { note: 'other' }, { sealedNote: '0x01' }, { pen: other }]) await t.refuses((await trade(pen, 5, { change }))(), 'QuantumSignatureWrong')
  await t.refuses((await trade(pen, 5, { key: owner }))(), 'QuantumSignatureWrong')
  await (await trade(pen, 5))()
  await t.refuses((await trade(pen, 4))(), 'QuantumLeafSpent')
  const { held } = (await t.snap(pen)).coins[0]
  await (await trade(pen, 6, { side: 'sell', amount: held }))()
})
test('a rehearsal needs no signature and leaves nothing behind', async () => {
  const pen = await open()
  await t.client.simulateContract({ account: account(1).address, address: pen, abi: penAbi, functionName: 'buy', args: [HKT, eth('0.01'), 1n, t.far, 'x', '0x', '0x'], stateOverride: withoutWriterKey(pen) })
  assert.equal((await t.snap(pen)).writerKey.next, 0)
})
test('the owner’s wallet key alone cannot take money out or loosen anything', async () => {
  const pen = await open()
  await (await trade(pen, 0))()
  const { held } = (await t.snap(pen)).coins[0]
  for (const [fn, args] of [['withdraw', [1n, fresh]], ['withdrawCoin', [HKT, 1n, fresh]], ['capAndEmpty', [fresh]], ['capOff', []], ['setLimits', [await t.limits()]], ['listCoin', COINS.LEWT], ['setOwnerKey', [NO_KEY]], ['setWriterKey', [NO_KEY]], ['setReaderKey', ['0x']], ['cancelUnlock', []], ['sell', [HKT, held, 1n, t.far, '', '0x', '0x']]])
    await t.refuses(t.call(t.owner, pen, fn, args), 'QuantumLocked')
  await t.call(t.owner, pen, 'capOn') // stopping stays easy
  const before = await t.client.getBalance({ address: fresh })
  const r = await asOwner(pen, 0, 'capAndEmpty', [fresh])
  console.log(`# withdrawal with a quantum signature: ${r.gasUsed} gas`)
  assert.equal(await t.client.getBalance({ address: fresh }), before + eth('0.99'))
  await asOwner(pen, 1, 'sell', [HKT, held, 1n, t.far, '', '0x', '0x'])
  const s = await t.snap(pen)
  assert.equal(s.coins[0].held, 0n); assert.equal(s.ownerKey.next, 2); assert.equal((await readLines(t.client, pen))[0].quantum, true)
})
test('the owner’s quantum key alone is not enough, and cannot be replayed', async () => {
  const pen = await open()
  await t.refuses(asOwner(pen, 0, 'withdraw', [1n, fresh], t.stranger), 'NotOwner')
  const data = encodeOwnerCall('withdraw', [1n, fresh]), sig = toHex(owner.sign(10, ownerDigest({ chainId: 57073, pen, data, deadline: t.far })))
  await t.refuses(t.call(t.owner, pen, 'asOwner', [encodeOwnerCall('withdraw', [2n, fresh]), t.far, sig]), 'QuantumSignatureWrong')
  await t.refuses(t.call(t.owner, pen, 'asOwner', [data, 1n, sig]), 'QuantumTooLate')
  await t.call(t.owner, pen, 'asOwner', [data, t.far, sig])
  await t.refuses(t.call(t.owner, pen, 'asOwner', [data, t.far, sig]), 'QuantumLeafSpent')
  await t.refuses(asOwner(pen, 11, 'withdraw', [eth('9'), fresh]), 'TransferFailed')
  await t.refuses(t.call(t.owner, pen, 'withdraw', [1n, fresh]), 'QuantumLocked')
})
test('a sealed note goes on chain and only the owner reads it', async () => {
  const pen = await open(), at = (await t.snap(pen)).readerKeyAt, pub = await readStored(t.client, at)
  assert.equal(pub, keys.readerKey)
  const sealedNote = seal(pub, pen, 'The chart looks painted. Small size only.')
  const r = await (await trade(pen, 0, { sealedNote }))()
  console.log(`# buy with signature and sealed note: ${r.gasUsed} gas`)
  const [line] = await readLines(t.client, pen)
  assert.equal(unseal(master, pen, await readStored(t.client, line.sealedNote)), 'The chart looks painted. Small size only.')
})
test('a key that is taken off and put back keeps its spent leaves', async () => {
  const pen = await t.open({}, ['HKT'], eth('1'), { writerKey: keys.writerKey })
  await (await trade(pen, 7))()
  await t.call(t.owner, pen, 'setWriterKey', [keys.writerKey]); assert.equal((await t.snap(pen)).writerKey.next, 8)
  await t.call(t.owner, pen, 'setWriterKey', [NO_KEY]); assert.equal((await t.snap(pen)).writerKey.next, 0)
  await t.call(t.owner, pen, 'setWriterKey', [keys.writerKey]); assert.equal((await t.snap(pen)).writerKey.next, 8)
  await t.refuses((await trade(pen, 7))(), 'QuantumLeafSpent')
})
// Last: these move the clock.
test('a lost code opens after seven days; the code can object', async () => {
  const pen = await open()
  await t.refuses(t.call(t.owner, pen, 'finishUnlock'), 'UnlockNotReady')
  await t.refuses(t.call(t.stranger, pen, 'askUnlock'), 'NotOwner')
  await t.call(t.owner, pen, 'askUnlock'); await t.refuses(t.call(t.owner, pen, 'finishUnlock'), 'UnlockNotReady')
  await asOwner(pen, 0, 'cancelUnlock', [])
  assert.equal((await t.snap(pen)).unlockAt, 0n)
  await t.call(t.owner, pen, 'askUnlock')
  await t.test.increaseTime({ seconds: 7 * 86400 + 1 }); await t.test.mine({ blocks: 1 })
  await t.call(t.owner, pen, 'finishUnlock')
  await t.call(t.owner, pen, 'withdraw', [eth('1'), fresh])
})
