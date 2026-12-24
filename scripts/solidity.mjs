// Compiles the contracts with fixed settings, so everyone gets the same bytecode.
import solc from 'solc'
import { readFileSync } from 'node:fs'
// line endings end up in the bytecode's metadata hash, so a Windows checkout must not change them
const read = (f) => readFileSync(new URL(`../contracts/${f}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const input = {
  language: 'Solidity',
  sources: { 'Inkgentic.sol': { content: read('Inkgentic.sol') }, 'Lms.sol': { content: read('Lms.sol') } },
  settings: { viaIR: true, evmVersion: 'cancun', optimizer: { enabled: true, runs: 400 }, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'evm.deployedBytecode.immutableReferences', 'storageLayout'] } } },
}
const out = JSON.parse(solc.compile(JSON.stringify(input)))
for (const e of out.errors ?? []) console.error(e.formattedMessage)
if (out.errors?.some((e) => e.severity === 'error')) throw new Error('The contracts do not compile')
export const contracts = out.contracts
export const compiler = solc.version()
