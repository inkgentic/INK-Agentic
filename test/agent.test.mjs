import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { toHex } from 'viem'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { setup, eth } from './helpers.mjs'
import { createKeyring } from '../agent/keyring.mjs'
import { newId, newMaster, readStored, readerKey, unseal } from '../shared/quantum.js'
import { readLines } from '../shared/ink.js'
let t, pen, mcp, dir, state
const KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' // anvil's public test account 1
const hex = (b) => toHex(b).slice(2), QUANTUM = `${hex(newId())}:${hex(newMaster())}`, master = newMaster()
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'inkgentic-')); state = join(dir, 'state.json')
  const ring = createKeyring(QUANTUM, state, { fresh: true })
  t = await setup(8614); pen = await t.open({}, ['HKT', 'INKU'], eth('1'), { writerKey: await ring.public(), readerKey: readerKey(master) })
  mcp = new Client({ name: 'test', version: '1' })
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: ['agent/cli.mjs', 'mcp'], env: { ...process.env, INKGENTIC_PEN: pen, INKGENTIC_KEY: KEY, INKGENTIC_QUANTUM: QUANTUM, INKGENTIC_STATE: state, INKGENTIC_RPC: t.url } }))
})
after(async () => { await mcp?.close(); t.stop(); rmSync(dir, { recursive: true, force: true }) })
const call = async (name, args = {}) => { await t.test.mine({ blocks: 1 }); const r = await mcp.callTool({ name, arguments: args }); return { bad: r.isError, text: r.content[0].text, data: r.isError ? null : JSON.parse(r.content[0].text) } }
const used = () => Object.values(JSON.parse(readFileSync(state, 'utf8')))[0]
test('an AI app trades with quantum signatures and leaves a sealed note', async () => {
  assert.equal((await mcp.listTools()).tools.length, 30)
  const s = (await call('pen_status')).data
  assert.equal(s.youAreTheWriter, true); assert.deepEqual(s.quantum, { everyTradeNeedsQuantumSignature: true, yourKeyFits: true, signaturesLeft: 1024, ownerNeedsRecoveryCode: false, canSealNotes: true })
  const dry = await call('buy', { coin: 'HKT', eth: '0.01', reason: 'dry' })
  assert.equal(dry.data?.sent, false, dry.text); assert.equal(used(), 0, 'a dry run uses no signature')
  const buy = await call('buy', { coin: 'HKT', eth: '0.01', reason: 'real', private_note: 'for your eyes only', dry_run: false })
  assert.equal(buy.data?.sent, true, buy.text); assert.equal(used(), 1)
  assert.equal((await call('sell', { coin: 'HKT', amount: 'all', reason: 'out', dry_run: false })).data.sent, true)
  const rows = (await call('pen_ledger')).data
  assert.deepEqual(rows.map((r) => [r.did, r.reason, r.quantumSigned, r.hasSealedNote]), [['sold', 'out', true, false], ['bought', 'real', true, true]])
  const lines = await readLines(t.client, pen)
  assert.equal(unseal(master, pen, await readStored(t.client, lines[1].sealedNote)), 'for your eyes only')
  assert.ok(!JSON.stringify(rows).includes('eyes'))
})
test('refusals come back in plain words', async () => {
  assert.match((await call('buy', { coin: 'HKT', eth: '0.5', reason: 'too big' })).text, /More ETH than one buy may use/)
  assert.match((await call('buy', { coin: 'NOPE', eth: '0.01', reason: 'x' })).text, /is not on this pen/)
})
test('two agents on one computer never take the same leaf, and a lost file skips ahead', async () => {
  const file = join(dir, 'race.json'), rings = Array.from({ length: 6 }, () => createKeyring(QUANTUM, file))
  writeFileSync(file, JSON.stringify({ [QUANTUM.slice(0, 32)]: 10 }))
  const sigs = await Promise.all(rings.flatMap((r) => [r.sign(0, new Uint8Array(32)), r.sign(0, new Uint8Array(32))]))
  assert.deepEqual(sigs.map((s) => new DataView(s.buffer).getUint32(0)).sort((a, b) => a - b), Array.from({ length: 12 }, (_, i) => i + 10))
  rmSync(file)
  assert.equal(new DataView((await rings[0].sign(5, new Uint8Array(32))).buffer).getUint32(0), 69)
  writeFileSync(file, JSON.stringify({ [QUANTUM.slice(0, 32)]: 1024 }))
  await assert.rejects(rings[0].sign(0, new Uint8Array(32)), /used all/)
})
