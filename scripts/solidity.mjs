// Compiles the contracts with fixed settings, so everyone gets the same bytecode.
import solc from 'solc'
import { readFileSync } from 'node:fs'
// line endings end up in the bytecode's metadata hash, so a Windows checkout must not change them
const read = (f) => readFileSync(new URL(`../contracts/${f}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
function compile(files) {
  const input = {
    language: 'Solidity',
    sources: Object.fromEntries(files.map((f) => [f, { content: read(f) }])),
    settings: { viaIR: true, evmVersion: 'cancun', optimizer: { enabled: true, runs: 400 }, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'evm.deployedBytecode.immutableReferences', 'storageLayout'] } } },
  }
  const out = JSON.parse(solc.compile(JSON.stringify(input)))
  for (const e of out.errors ?? []) console.error(e.formattedMessage)
  if (out.errors?.some((e) => e.severity === 'error')) throw new Error('The contracts do not compile')
  return out.contracts
}
export const contracts = compile(['Inkgentic.sol', 'Lms.sol'])
/** Compiled apart, so that work on these can never change the bytecode of the contract that is on Ink. */
export const agentContracts = () => compile(['Agents.sol', 'Lms.sol'])['Agents.sol']
export const compiler = solc.version()
