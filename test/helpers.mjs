import assert from 'node:assert/strict'
import { parseEther, parseEventLogs } from 'viem'
import { fork, account, COINS } from '../scripts/fork.mjs'
import { hubAbi, penAbi, quote, less } from '../shared/ink.js'
import { NO_KEY } from '../shared/quantum.js'
export const eth = parseEther
export const names = Object.keys(COINS)
export async function setup(port) {
  const f = await fork(port)
  const hub = await f.deploy()
  const owner = f.wallet(0), writer = f.wallet(1), stranger = f.wallet(2)
  const now = async () => (await f.client.getBlock()).timestamp
  const limits = async (o = {}) => ({ perBuy: eth('0.02'), perDay: eth('0.05'), maxLoss: eth('0.01'), maxSaleLossBps: 3000, expiry: Number(await now()) + 30 * 86400, ...o })
  const open = async (o = {}, coins = names, value = eth('1'), keys = {}) => {
    const setup = { writer: account(1).address, name: 'Test pen', limits: await limits(o), tokens: coins.map((n) => COINS[n][0]), factories: coins.map((n) => COINS[n][1]), writerKey: NO_KEY, ownerKey: NO_KEY, readerKey: '0x', ...keys }
    const r = await f.send(owner, { address: hub, abi: hubAbi, functionName: 'openPen', value, args: [setup] })
    return parseEventLogs({ abi: hubAbi, logs: r.logs, eventName: 'Opened' })[0].args.pen
  }
  const bare = async () => ({ writer: account(1).address, name: 'x', limits: await limits(), tokens: [], factories: [], writerKey: NO_KEY, ownerKey: NO_KEY, readerKey: '0x' })
  const snap = (pen) => f.client.readContract({ address: pen, abi: penAbi, functionName: 'snapshot' })
  const call = (from, pen, functionName, args = []) => f.send(from, { address: pen, abi: penAbi, functionName, args })
  const far = 2n ** 40n
  const buy = async (pen, name, value, { from = writer, note = 'test reason', min } = {}) => {
    const c = (await snap(pen)).coins.find((x) => x.coin === COINS[name][0]) ?? { factory: COINS[name][1], launchId: 0n }
    const minOut = min ?? less(await quote(f.client, { coin: COINS[name][0], factory: c.factory, launchId: c.launchId, side: 'buy', amount: value }), 3)
    return call(from, pen, 'buy', [COINS[name][0], value, minOut, far, note, '0x', '0x'])
  }
  const sell = (pen, name, amount, { from = writer, note = 'test reason', min = 1n } = {}) => call(from, pen, 'sell', [COINS[name][0], amount, min, far, note, '0x', '0x'])
  const refuses = (promise, error) => assert.rejects(promise, (e) => {
    const got = e.walk?.((x) => x?.data?.errorName)?.data?.errorName
    assert.equal(got, error, `expected ${error}, got ${got ?? e.shortMessage ?? e.message}`)
    return true
  })
  return { ...f, hub, owner, writer, stranger, limits, bare, open, snap, call, buy, sell, refuses, now, far }
}
