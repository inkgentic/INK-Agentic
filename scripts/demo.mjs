// The whole product on this computer: a private copy of Ink, a fresh contract, one pen with a few trades, and the site.
import { spawn } from 'node:child_process'
import { parseEther, parseEventLogs } from 'viem'
import { fork, account, COINS } from './fork.mjs'
import { rpcCache } from './rpc-cache.mjs'
import { hubAbi } from '../shared/ink.js'
import { connect } from '../agent/core.mjs'
import { createKeyring } from '../agent/keyring.mjs'
import { newId, newMaster, NO_KEY, toCard } from '../shared/quantum.js'
import { toHex } from 'viem'
console.log('Copying what the demo needs from Ink. The first start takes about a minute.')
const cache = await rpcCache({ fresh: true, name: 'demo' })
Object.assign(process.env, { INK_RPC: cache.url, INK_BLOCK: String(cache.block) })
const f = await fork(8545), hub = await f.deploy()
await f.test.setNextBlockTimestamp({ timestamp: BigInt(Math.floor(Date.now() / 1000)) }).catch(() => {})
const hex = (b) => toHex(b).slice(2), quantum = `${hex(newId())}:${hex(newMaster())}`, state = 'node_modules/.cache/inkgentic/demo-leaves.json'
const ring = createKeyring(quantum, state, { fresh: true })
const picks = ['HKT', 'INKU']
const r = await f.send(f.wallet(0), { address: hub, abi: hubAbi, functionName: 'openPen', value: parseEther('0.5'), args: [{ writer: account(1).address, name: 'Demo pen', limits: { perBuy: parseEther('0.02'), perDay: parseEther('0.06'), maxLoss: parseEther('0.02'), maxSaleLossBps: 2500, expiry: Math.floor(Date.now() / 1000) + 30 * 86400 }, tokens: picks.map((n) => COINS[n][0]), factories: picks.map((n) => COINS[n][1]), writerKey: await ring.public(), ownerKey: NO_KEY, readerKey: '0x' }] })
const pen = parseEventLogs({ abi: hubAbi, logs: r.logs, eventName: 'Opened' })[0].args.pen
const key = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' // anvil's public test account 1
const agent = connect({ INKGENTIC_PEN: pen, INKGENTIC_KEY: key, INKGENTIC_QUANTUM: quantum, INKGENTIC_STATE: state, INKGENTIC_RPC: f.url })
for (const [side, coin, amount, reason] of [['buy', 'HKT', '0.015', 'Demo: first buy, deepest pool on the list'], ['buy', 'INKU', '0.008', 'Demo: small second position'], ['sell', 'HKT', '50%', 'Demo: take half back to ETH']]) {
  await f.test.mine({ blocks: 1 })
  await agent.trade(side, { coin, amount, reason, dryRun: false })
}
console.log(`Demo pen ${pen}\nContract ${hub}\n\nThe demo agent’s card, to open another pen for it:\n${toCard(account(1).address, await ring.key())}\n\nTo trade as the demo agent, put this in .env (pretend money, public test key):\nINKGENTIC_RPC=${f.url}\nINKGENTIC_PEN=${pen}\nINKGENTIC_KEY=${key}\nINKGENTIC_QUANTUM=${quantum}\nINKGENTIC_STATE=${state}\n`)
const port = process.env.PORT ?? '4173'
const site = spawn(process.execPath, ['server/index.mjs'], { stdio: 'inherit', env: { ...process.env, PORT: port, HOST: '127.0.0.1', INKGENTIC_HUB: hub, INKGENTIC_PUBLIC_RPC: f.url, INKGENTIC_DEMO: '1', INKGENTIC_SIGN_SEED: process.env.INKGENTIC_SIGN_SEED ?? hex(newMaster()) } })
const end = () => { site.kill(); f.stop(); cache.close(); process.exit() }
process.on('SIGINT', end); process.on('SIGTERM', end); site.on('exit', end)
