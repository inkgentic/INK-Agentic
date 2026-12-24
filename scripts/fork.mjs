// A private copy of Ink mainnet on this computer (anvil fork). Pretend money, real coins and prices.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { createPublicClient, createTestClient, createWalletClient, http, publicActions, encodeDeployData } from 'viem'
import { mnemonicToAccount } from 'viem/accounts'
import { ink, hubAbi, ROUTER, RPC, roomy } from '../shared/ink.js'
import { hubBytecode } from '../shared/bytecode.js'

const require = createRequire(import.meta.url)
const bin = require.resolve(`@foundry-rs/anvil-${process.platform}-${process.arch === 'x64' ? 'amd64' : process.arch}/package.json`)
  .replace('package.json', `bin/anvil${process.platform === 'win32' ? '.exe' : ''}`)
// anvil's public test phrase; these keys hold nothing on any real chain
const PHRASE = 'test test test test test test test test test test test junk'
export const account = (i) => mnemonicToAccount(PHRASE, { addressIndex: i })

export async function fork(port, { quiet = true } = {}) {
  const url = `http://127.0.0.1:${port}`
  const child = spawn(bin, ['--port', String(port), '--fork-url', process.env.INK_RPC ?? RPC, '--chain-id', '57073', '--silent', ...(process.env.INK_TIME ? ['--timestamp', process.env.INK_TIME] : []), ...(process.env.INK_BLOCK ? ['--fork-block-number', process.env.INK_BLOCK] : [])], { stdio: quiet ? 'ignore' : 'inherit' })
  const stop = () => child.kill()
  process.once('exit', stop)
  const transport = http(url, { timeout: 60_000, retryCount: 0 })
  const client = createPublicClient({ chain: ink, transport, pollingInterval: 50 })
  const test = createTestClient({ chain: ink, transport, mode: 'anvil' }).extend(publicActions)
  for (let i = 0; ; i++) {
    try { await client.getBlockNumber(); break } catch { if (i > 80 || child.exitCode !== null) throw new Error('anvil did not start'); await new Promise((r) => setTimeout(r, 250)) }
  }
  const wallet = (i) => createWalletClient({ account: account(i), chain: ink, transport })
  const send = async (from, request) => {
    // Hookit's Anti-MEV allows one swap per block, and a simulation runs in the latest block
    await test.mine({ blocks: 1 })
    const { request: ready } = await client.simulateContract({ account: from.account, ...request })
    const receipt = await client.waitForTransactionReceipt({ hash: await from.writeContract({ ...ready, gas: roomy(await client.estimateContractGas(ready)) }) })
    if (receipt.status !== 'success') throw new Error(`reverted, used ${receipt.gasUsed} gas`)
    return receipt
  }
  const deploy = async () => {
    // fork accounts can carry leftover code from mainnet; clear it so they act as plain wallets
    await Promise.all([0, 1, 2, 3].map(async (i) => { await test.setCode({ address: account(i).address, bytecode: '0x' }); await test.setBalance({ address: account(i).address, value: 10n ** 19n }) }))
    const hash = await wallet(0).sendTransaction({ data: encodeDeployData({ abi: hubAbi, bytecode: hubBytecode, args: [ROUTER] }) })
    return (await client.waitForTransactionReceipt({ hash })).contractAddress
  }
  return { url, client, test, wallet, send, deploy, stop }
}

export const COINS = {
  HKT: ['0xcf010BA185Fd6ee6027b141e2C32614D673f8258', '0xAB6eaE3092AE574BEF0A16505FDf137072DCafdd'],
  LEWT: ['0xfa86d16e2158B0C4d4C9ea04CeC093cf9477cd38', '0x145c3F3560c23fDA93eA79f2EfeB7f33D8A9Ff3e'],
  INKU: ['0xf828e4b6748b9ae6682A7ebB894F2659eeCC7318', '0x8098eD381d8145682618Eb2de779dB0d06d4050a'],
}
