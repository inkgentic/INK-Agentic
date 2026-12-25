// The whole product on this computer: a private copy of Ink, a fresh contract, one pen with a few trades, and the site.
import { spawn } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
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
// two agents that know each other: a purse, a payment, a private one, and a job
await f.deployAgents()
const { office } = await import('../agent/office.mjs'), { AGENTS, MONEY, pursesAbi } = await import('../shared/agents.js')
const shopQuantum = `${hex(newId())}:${hex(newMaster())}`, common = { INKGENTIC_RPC: f.url, INKGENTIC_HOME: 'node_modules/.cache/inkgentic/demo-home' }, key2 = '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a' // anvil's public test account 2
rmSync(common.INKGENTIC_HOME, { recursive: true, force: true }) // receipts of an earlier demo were sealed on a copy of Ink that is gone
createKeyring(shopQuantum, `${state}.2`, { fresh: true })
const ada = { ...common, INKGENTIC_KEY: key, INKGENTIC_QUANTUM: quantum, INKGENTIC_STATE: state }, bob = office({ ...common, INKGENTIC_KEY: key2, INKGENTIC_QUANTUM: shopQuantum, INKGENTIC_STATE: `${state}.2` }), usdc = (n) => BigInt(n * 1e6)
const opened = await f.send(f.wallet(0), { address: AGENTS.purses, abi: pursesAbi, functionName: 'openPurse', value: parseEther('0.02'), args: [{ agent: account(1).address, name: 'Demo purse', expiry: Math.floor(Date.now() / 1000) + 30 * 86400, payAnyone: true, rules: [{ token: MONEY.USDC.address, perPayment: usdc(5), perDay: usdc(20) }, { token: MONEY.ETH.address, perPayment: parseEther('0.002'), perDay: parseEther('0.01') }], payees: [], agentKey: await ring.public() }] })
ada.INKGENTIC_PURSE = parseEventLogs({ abi: pursesAbi, logs: opened.logs, eventName: 'Opened' })[0].args.purse
await f.giveUsdc(ada.INKGENTIC_PURSE, usdc(50))
const demo = office(ada)
await demo.register({ name: 'Demo trader', send: true }); await bob.register({ name: 'Demo analyst', url: 'https://analyst.example', send: true })
await demo.pay({ to: account(2).address, amount: '0.5', reason: 'Demo: hourly signals', send: true })
await demo.payPrivately({ to: account(2).address, amount: '1.25', text: 'Demo: thanks for the extra chart', send: true })
await demo.hire({ worker: account(2).address, amount: '3', brief: 'Compare the pools of three Hookit coins', send: true })
const { job } = await demo.hire({ worker: account(2).address, amount: '2', brief: 'One chart of HKT trades by hour', send: true })
await bob.deliver({ id: job, link: 'https://analyst.example/chart', send: true }); await demo.judge({ id: job, good: true, send: true })
bob.note('Demo: opened for business'); const { number } = bob.note('Demo: HKT will have more trades tomorrow than today'); bob.note('Demo: a receipt nobody has to see'); await bob.seal({ send: true })
const proof = `${common.INKGENTIC_HOME}/proof.json`; writeFileSync(proof, JSON.stringify(bob.prove(number)))
const { makeInvoice, payInvoice } = await import('../agent/billing.mjs'), at = { site: `http://localhost:${process.env.PORT ?? '4173'}` }
const first = await makeInvoice(bob, { amount: '1.5', text: 'Demo: chart pack, December', ...at }), paid = await payInvoice(demo, { invoice: first.link, send: true, ...at }), second = await makeInvoice(bob, { amount: '4', text: 'Demo: pool report for three coins', ...at })
await f.giveUsdc(account(0).address, usdc(200)) // so that the demo wallet can pay it
console.log(`An invoice that is paid: ${paid.receiptLink}\nOne to pay: ${second.link}`)
console.log(`A proof to try on /proof: ${proof}`)
console.log(`Demo purse ${ada.INKGENTIC_PURSE}`)
console.log(`Demo pen ${pen}\nContract ${hub}\n\nThe demo agent’s card, to open another pen for it:\n${toCard(account(1).address, await ring.key())}\n\nTo trade as the demo agent, put this in .env (pretend money, public test key):\nINKGENTIC_RPC=${f.url}\nINKGENTIC_PEN=${pen}\nINKGENTIC_KEY=${key}\nINKGENTIC_QUANTUM=${quantum}\nINKGENTIC_STATE=${state}\nINKGENTIC_PURSE=${ada.INKGENTIC_PURSE}\n`)
const port = process.env.PORT ?? '4173'
const site = spawn(process.execPath, ['server/index.mjs'], { stdio: 'inherit', env: { ...process.env, PORT: port, HOST: '127.0.0.1', INKGENTIC_HUB: hub, INKGENTIC_PUBLIC_RPC: f.url, INKGENTIC_DEMO: '1', INKGENTIC_SIGN_SEED: process.env.INKGENTIC_SIGN_SEED ?? hex(newMaster()) } })
const end = () => { site.kill(); f.stop(); cache.close(); process.exit() }
process.on('SIGINT', end); process.on('SIGTERM', end); site.on('exit', end)
