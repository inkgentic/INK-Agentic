// Is the contract at an address really this source code? Compiles contracts/ here and compares it with the code on Ink.
//   npm run verify -- 0x… [rpc]
import { isAddress, getAddress } from 'viem'
import { fileURLToPath } from 'node:url'
import { ROUTER, RPC, hubAbi, penAbi, reader } from '../shared/ink.js'
import { contracts } from './solidity.mjs'

const same = (compiled, code) => {
  // immutable values are written into the code at creation, so blank them on both sides and check them by reading
  const blank = (hex) => { let h = hex.replace(/^0x/, ''); for (const r of Object.values(compiled.evm.deployedBytecode.immutableReferences).flat()) h = h.slice(0, r.start * 2) + '0'.repeat(r.length * 2) + h.slice((r.start + r.length) * 2); return h }
  return blank(compiled.evm.deployedBytecode.object) === blank(code)
}
export async function verify(client, hub) {
  const { Inkgentic, Pen } = contracts['Inkgentic.sol'], code = await client.getCode({ address: hub })
  if (!code) return { ok: false, why: 'There is no contract at this address.' }
  if (!same(Inkgentic, code)) return { ok: false, why: 'The code at this address is not this INKgentic contract.' }
  const template = await client.readContract({ address: hub, abi: hubAbi, functionName: 'template' }), pen = await client.getCode({ address: template })
  if (!pen || !same(Pen, pen)) return { ok: false, why: 'The pen template is not this code.' }
  const [router, from] = await Promise.all(['router', 'hub'].map((functionName) => client.readContract({ address: template, abi: penAbi, functionName })))
  if (router !== ROUTER) return { ok: false, why: `Pens would trade through another router: ${router}` }
  if (from !== getAddress(hub)) return { ok: false, why: 'The pen template belongs to another contract.' }
  return { ok: true, template, router }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [hub, rpc] = process.argv.slice(2)
  if (!isAddress(hub ?? '')) { console.error('Use: npm run verify -- <address of the INKgentic contract> [rpc]'); process.exit(1) }
  const r = await verify(reader(rpc ?? RPC), hub)
  console.log(r.ok ? `Match. The contract at ${hub} is this source code.\nPen template: ${r.template}\nRouter: ${r.router}` : r.why)
  process.exitCode = r.ok ? 0 : 1
}
