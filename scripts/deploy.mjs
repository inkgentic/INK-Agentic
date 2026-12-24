// Creates the INKgentic contract from the agent's own wallet. The contract has no owner, so it does not matter who creates it.
//   npm run deploy         looks, and shows the cost
//   npm run deploy:send    creates it
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createWalletClient, encodeDeployData, formatEther, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { ROUTER, RPC, hubAbi, ink, reader, roomy } from '../shared/ink.js'
import { hubBytecode } from '../shared/bytecode.js'
import { Plain, explain } from '../agent/core.mjs'
import { unlock } from '../agent/vault.mjs'
import { verify } from './verify.mjs'

const env = process.env, FILE = env.INKGENTIC_DEPLOYMENT || 'deployment.json'
async function main() {
  await unlock(env)
  if (!env.INKGENTIC_KEY) throw new Plain('There is no agent key here. Make one first: node agent/cli.mjs new-key')
  const account = privateKeyToAccount(env.INKGENTIC_KEY.startsWith('0x') ? env.INKGENTIC_KEY : `0x${env.INKGENTIC_KEY}`), rpc = env.INKGENTIC_RPC || RPC, client = reader(rpc)
  if ((await client.getChainId()) !== ink.id) throw new Plain('This RPC is not Ink.')
  const save = (x) => writeFileSync(FILE, `${JSON.stringify(x, null, 2)}\n`)
  const finish = async (hash) => {
    const r = await client.waitForTransactionReceipt({ hash, timeout: 90_000 }).catch(() => { throw new Plain(`Not confirmed yet: ${hash}\nRun the same command again to look once more. It will not create a second contract.`) })
    if (r.status !== 'success') throw new Plain(`The network refused the transaction: ${hash}\nRemove ${FILE} to try again.`)
    // the RPC's nodes are not always at the same block, so the code can show up a few seconds after the receipt
    let check
    for (let i = 0; i < 10; i++) { check = await verify(client, r.contractAddress).catch((e) => ({ ok: false, why: explain(e) })); if (check.ok) break; await new Promise((ok) => setTimeout(ok, 2000)) }
    if (!check.ok) throw new Plain(`The contract is at ${r.contractAddress}, but the check failed: ${check.why}`)
    save({ chainId: ink.id, address: r.contractAddress, hash, block: Number(r.blockNumber) })
    console.log(`The contract is on Ink, and its code matches this source.\n\nAddress: ${r.contractAddress}\nTransaction: ${hash}`)
  }
  // an earlier run may have sent it already
  if (existsSync(FILE)) { const old = JSON.parse(readFileSync(FILE, 'utf8')); if (old.address) return console.log(`Already created: ${old.address}`); return finish(old.hash) }

  const data = encodeDeployData({ abi: hubAbi, bytecode: hubBytecode, args: [ROUTER] })
  const [balance, price, gas] = await Promise.all([client.getBalance({ address: account.address }), client.getGasPrice(), client.estimateGas({ account: account.address, data, stateOverride: [{ address: account.address, balance: 10n ** 18n }] })])
  // Ink's own fee plus a small one for Ethereum; ten times today's price leaves room for a jump
  const cost = gas * price, need = roomy(gas) * price * 10n
  console.log(`Agent wallet: ${account.address}\nBalance:      ${formatEther(balance)} ETH on Ink\nCost now:     about ${formatEther(cost)} ETH`)
  if (balance < need) throw new Plain(`\nSend this wallet a little ETH on the Ink network first. ${formatEther(need > 10n ** 15n ? need : 10n ** 15n)} ETH is plenty.`)
  if (!process.argv.includes('--send')) return console.log('\nReady. Nothing was sent. To create the contract: npm run deploy:send')
  const hash = await createWalletClient({ account, chain: ink, transport: http(rpc, { retryCount: 0 }) }).sendTransaction({ data, gas: roomy(gas) })
  save({ chainId: ink.id, hash })
  console.log(`Sent: ${hash}`)
  await finish(hash)
}
main().catch((e) => { console.error(explain(e)); process.exitCode = 1 })
