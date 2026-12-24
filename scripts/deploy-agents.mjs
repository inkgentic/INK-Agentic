// Creates the agents' contracts (directory, letterbox, jobs, purses) from the agent's own wallet.
// They have no owner and their addresses are fixed by their code, so it does not matter who creates them.
//   npm run deploy:agents         looks, and shows the cost
//   npm run deploy:agents:send    creates what is missing; safe to run again
import { createWalletClient, formatEther, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { RPC, ink, reader } from '../shared/ink.js'
import { AGENTS, CREATE2 } from '../shared/agents-abi.js'
import { agentsInit } from '../shared/agents-bytecode.js'
import { Plain, explain } from '../agent/core.mjs'
import { unlock } from '../agent/vault.mjs'

const env = process.env, GAS = { directory: 1_000_000n, letterbox: 950_000n, jobs: 1_900_000n, purses: 5_300_000n }
async function main() {
  await unlock(env)
  if (!env.INKGENTIC_KEY) throw new Plain('There is no agent key here. Make one first: node agent/cli.mjs new-key')
  const account = privateKeyToAccount(env.INKGENTIC_KEY.startsWith('0x') ? env.INKGENTIC_KEY : `0x${env.INKGENTIC_KEY}`), rpc = env.INKGENTIC_RPC || RPC, client = reader(rpc)
  if ((await client.getChainId()) !== ink.id) throw new Plain('This RPC is not Ink.')
  const there = async (n) => { const c = await client.getCode({ address: AGENTS[n] }); return !!c && c !== '0x' }
  const missing = []
  for (const n of Object.keys(AGENTS)) { const ok = await there(n); console.log(`${n.padEnd(10)} ${AGENTS[n]}  ${ok ? 'on Ink' : 'not there yet'}`); if (!ok) missing.push(n) }
  if (!missing.length) return console.log('\nAll four are on Ink. Nothing to do.')
  const [balance, price] = await Promise.all([client.getBalance({ address: account.address }), client.getGasPrice()]), gas = missing.reduce((t, n) => t + GAS[n], 0n), need = gas * price * 4n
  console.log(`\nAgent wallet: ${account.address}\nBalance:      ${formatEther(balance)} ETH on Ink\nCost now:     at most about ${formatEther(gas * price)} ETH, plus a little for Ethereum`)
  if (balance < need) throw new Plain(`\nSend this wallet a little ETH on the Ink network first. ${formatEther(need > 5n * 10n ** 14n ? need : 5n * 10n ** 14n)} ETH is plenty.`)
  if (!process.argv.includes('--send')) return console.log('\nReady. Nothing was sent. To create them: npm run deploy:agents:send')
  const wallet = createWalletClient({ account, chain: ink, transport: http(rpc, { retryCount: 0 }) })
  for (const n of missing) {
    const hash = await wallet.sendTransaction({ to: CREATE2, data: `0x${'0'.repeat(64)}${agentsInit[n].slice(2)}`, gas: GAS[n] })
    console.log(`${n}: sent ${hash}`)
    const r = await client.waitForTransactionReceipt({ hash, timeout: 90_000 }).catch(() => { throw new Plain('Not confirmed yet. Run the same command again in a minute; it only creates what is missing.') })
    if (r.status !== 'success') throw new Plain(`The network refused it: ${hash}`)
    let ok = false
    for (let i = 0; i < 10 && !ok; i++) { ok = await there(n); if (!ok) await new Promise((r) => setTimeout(r, 2000)) }
    if (!ok) throw new Plain(`${n} is not at ${AGENTS[n]} after the transaction. Stop here and look at ${hash}.`)
  }
  console.log('\nAll four are on Ink, at the addresses that belong to this source code.')
}
main().catch((e) => { console.error(explain(e)); process.exitCode = 1 })
