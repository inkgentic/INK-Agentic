// Reading Ink for any agent: accounts, tokens, transactions, contract reads and rehearsals. Nothing here can sign.
// Names and texts from contracts are written by strangers, so they are cut short and marked.
import { decodeEventLog, encodeFunctionData, erc20Abi, formatEther, formatGwei, formatUnits, getAddress, parseAbiItem, parseEther, zeroAddress } from 'viem'
import { MONEY, anAddress, balanceOf, showMoney } from '../shared/agents.js'
import { EXPLORER } from '../shared/ink.js'
import { Plain } from './plain.mjs'

const cut = (x, n = 300) => String(x).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n)
const plain = (x, depth = 0) => (typeof x === 'bigint' ? `${x}` : typeof x === 'string' ? cut(x, 2000) : depth > 6 ? '…' : Array.isArray(x) ? x.slice(0, 100).map((y) => plain(y, depth + 1)) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).slice(0, 60).map(([k, v]) => [k, plain(v, depth + 1)])) : x)
const at = (x, what) => { try { return anAddress(x, what) } catch (e) { throw new Plain(e.message) } }

/** "transfer(address,uint256)" or the full line from the source, both work. */
function method(signature) {
  if (typeof signature !== 'string' || signature.length > 500) throw new Plain('Give the function as text, such as "balanceOf(address) view returns (uint256)".')
  try { const item = parseAbiItem(/^\s*function\s/.test(signature) ? signature : `function ${signature}`); if (item.type !== 'function') throw 0; return item } catch { throw new Plain(`"${cut(signature, 80)}" is not a function we can read. Example: "balanceOf(address) view returns (uint256)".`) }
}
function values(item, args = []) {
  if (args.length !== item.inputs.length) throw new Plain(`${item.name} takes ${item.inputs.length} values, not ${args.length}.`)
  return args.map((x, i) => { const t = item.inputs[i].type; if (/^u?int\d*$/.test(t)) { try { return BigInt(x) } catch { throw new Plain(`Value ${i + 1} must be a whole number.`) } } if (t === 'bool') return x === true || x === 'true'; if (/\]$|^tuple/.test(t) && typeof x === 'string') { try { return JSON.parse(x) } catch { throw new Plain(`Value ${i + 1} must be a JSON list.`) } } return x })
}

export const toolkit = (client) => ({
  async account(address) {
    const who = at(address, 'This'), known = Object.values(MONEY)
    const [code, sent, ...has] = await Promise.all([client.getCode({ address: who }), client.getTransactionCount({ address: who }), ...known.map((m) => balanceOf(client, m.address, who))])
    return { address: who, kind: !code || code === '0x' ? 'wallet' : /^0xef0100/.test(code) ? 'wallet with delegated code (EIP-7702)' : 'contract', transactionsSent: sent, has: known.map((m, i) => showMoney(has[i], m.address)), explorer: `${EXPLORER}/address/${who}` }
  },
  async token(address, holder) {
    const token = at(address, 'The token'), read = (functionName, args) => client.readContract({ address: token, abi: erc20Abi, functionName, args })
    const [name, symbol, decimals, supply] = await Promise.all([read('name'), read('symbol'), read('decimals'), read('totalSupply')]).catch(() => { throw new Plain('This is not a token we can read.') })
    const official = Object.values(MONEY).find((m) => m.address !== zeroAddress && m.address.toLowerCase() === token.toLowerCase())
    return { address: token, name: cut(name, 60), symbol: cut(symbol, 20), decimals, supply: formatUnits(supply, decimals), knownToINKgentic: official?.symbol ?? null, held: holder ? formatUnits(await read('balanceOf', [at(holder, 'The holder')]), decimals) : undefined, warning: 'Anyone can give a token any name. Compare the address.' }
  },
  async transaction(hash) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash ?? '')) throw new Plain('A transaction hash has 0x and 64 characters.')
    const [t, r] = await Promise.all([client.getTransaction({ hash }).catch(() => null), client.getTransactionReceipt({ hash }).catch(() => null)])
    if (!t) throw new Plain('Ink does not know this transaction.')
    const moves = []
    for (const l of r?.logs ?? []) { try { const { args } = decodeEventLog({ abi: erc20Abi, eventName: 'Transfer', topics: l.topics, data: l.data }); if (args.value !== undefined && moves.length < 30) moves.push({ token: getAddress(l.address), from: args.from, to: args.to, amount: showMoney(args.value, l.address) }) } catch {} }
    return { hash, state: !r ? 'waiting' : r.status === 'success' ? 'done' : 'failed', block: r ? Number(r.blockNumber) : null, from: t.from, to: t.to, eth: formatEther(t.value), function: t.input.slice(0, 10), feeEth: r ? formatEther(r.gasUsed * r.effectiveGasPrice + BigInt(r.l1Fee ?? 0)) : null, tokenMoves: moves, explorer: `${EXPLORER}/tx/${hash}` }
  },
  async read(address, signature, args) {
    const item = method(signature)
    if (!item.outputs.length) throw new Plain('Say what the function returns, such as "returns (uint256)".')
    return { contract: at(address, 'The contract'), function: item.name, answer: plain(await client.readContract({ address: at(address), abi: [{ ...item, stateMutability: 'view' }], functionName: item.name, args: values(item, args) })) }
  },
  /** What would happen if `from` sent this now. No key, no signature, nothing sent. */
  async rehearse({ from, to, signature, args, eth = '0' }) {
    if (!/^\d*\.?\d{1,18}$/.test(eth)) throw new Plain('Say the ETH as a number, such as 0.01.')
    const item = signature ? method(signature) : null, call = { account: at(from, 'The sender'), to: at(to, 'The receiver'), value: parseEther(eth), data: item ? encodeFunctionData({ abi: [item], functionName: item.name, args: values(item, args) }) : undefined }
    try {
      const [{ data }, gas, price] = await Promise.all([client.call(call), client.estimateGas(call), client.getGasPrice()])
      return { wouldWork: true, returns: data ? cut(data, 1000) : null, gas: Number(gas), executionFeeEth: formatEther(gas * price) }
    } catch (e) { return { wouldWork: false, why: cut(e.walk?.((x) => x?.reason)?.reason ?? e.shortMessage ?? e.message) } }
  },
  async network() {
    const [block, price] = await Promise.all([client.getBlock(), client.getGasPrice()])
    return { chain: 'Ink', id: client.chain.id, block: Number(block.number), at: new Date(Number(block.timestamp) * 1000).toISOString(), gasPriceGwei: formatGwei(price), plainTransferEth: formatEther(21_000n * price), note: 'Ink adds a small fee for storing the transaction on Ethereum.' }
  },
})
