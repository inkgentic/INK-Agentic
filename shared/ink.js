// Everything the site, the server and the agent tools share about Ink, Hookit and pens.
import { createPublicClient, encodeFunctionData, fallback, toHex, defineChain, http, parseAbi, zeroAddress } from 'viem'
import { checkAbi, hubAbi, penAbi, writerKeySlot } from './abi.js'

export { checkAbi, hubAbi, penAbi }
export const ROUTER = '0x163e77A0Ac77dC88c918527038feac6E8AEB80E8'
/** The INKgentic contract on Ink, created on 2026-12-24 in block 64599118. */
export const HUB = '0x8af2a8B983064c294592793Be57655e98c73b478'
/** The project's coin on Hookit, INKGENT. A pen does not need it. */
export const TOKEN = '0x18DC375b4B28391A8edca133Ae973447637462F8'
export const EXPLORER = 'https://explorer.inkonchain.com'
export const RPC = 'https://rpc-gel.inkonchain.com'
/** Asked when the first does not answer. Both belong to Ink. */
export const RPC2 = 'https://rpc-qnd.inkonchain.com'
export const HOOKIT = 'https://www.hookit.fun'

export const ink = defineChain({
  id: 57073,
  name: 'Ink',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [RPC, RPC2] } },
  blockExplorers: { default: { name: 'Ink Explorer', url: EXPLORER } },
  contracts: { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } },
})

export const routerAbi = parseAbi([
  'struct Hop { address factory; uint256 id; uint8 market; uint160 sqrtPriceLimitX96; }',
  'function quoteExactIn(address currencyIn, address currencyOut, uint256 amountIn, Hop[] hops, address hint, uint256 deadline) returns (uint256)',
])
export const factoryAbi = parseAbi(['function tokenLaunchId(address token) view returns (uint256)'])

const line = (url) => http(url, { retryCount: 2, timeout: 15_000 })
/** Reads from one RPC; Ink's public one has a second behind it. */
export const reader = (rpc = RPC) => createPublicClient({ chain: ink, transport: rpc === RPC ? fallback([line(RPC), line(RPC2)]) : line(rpc) })

const inTenMinutes = () => BigInt(Math.floor(Date.now() / 1000) + 600)

/** What the router pays out right now, every hook fee included. */
export async function quote(client, { coin, factory, launchId, side, amount, hint }) {
  const { result } = await client.simulateContract({
    address: ROUTER,
    abi: routerAbi,
    functionName: 'quoteExactIn',
    args: [
      side === 'buy' ? zeroAddress : coin,
      side === 'buy' ? coin : zeroAddress,
      amount,
      [{ factory, id: BigInt(launchId), market: 0, sqrtPriceLimitX96: 0n }],
      hint ?? '0x000000000000000000000000000000000000dEaD',
      2n ** 40n, // only a question, so no deadline
    ],
  })
  return result
}

/** Buy and sell straight back, as quotes only. `kept` is the share of the ETH that comes back. */
export async function roundTrip(client, coin, ethIn) {
  const coins = await quote(client, { ...coin, side: 'buy', amount: ethIn })
  const ethBack = await quote(client, { ...coin, side: 'sell', amount: coins })
  return { coins, ethBack, kept: Number((ethBack * 10_000n) / ethIn) / 10_000 }
}

export const readPen = (client, pen, blockNumber) => client.readContract({ address: pen, abi: penAbi, functionName: 'snapshot', blockNumber })
export const readLines = (client, pen, skip = 0, take = 50, blockNumber) =>
  client.readContract({ address: pen, abi: penAbi, functionName: 'lines', args: [BigInt(skip), BigInt(take)], blockNumber })

export const less = (amount, slippagePct) => (amount * BigInt(Math.round((100 - slippagePct) * 100))) / 10_000n
export const deadline = inTenMinutes

/** A coin's hook can do extra work when the block changes, so the exact estimate is sometimes too little. Unused gas is not charged. */
export const roomy = (gas) => (gas * 14n) / 10n

/** For a rehearsal: the pen as if it had no writer key, so that asking does not use up a signature. */
export const withoutWriterKey = (pen) => [{ address: pen, stateDiff: [0n, 1n].map((i) => ({ slot: toHex(writerKeySlot + i, { size: 32 }), value: toHex(0n, { size: 32 }) })) }]
export const encodeOwnerCall = (functionName, args) => encodeFunctionData({ abi: penAbi, functionName, args })

/** The contract's errors in plain words. */
export const PLAIN = {
  NotWriter: 'This key is not the writer of this pen.',
  NotOwner: 'Only the owner of this pen can do that.',
  Capped: 'The cap is on. The owner stopped this pen.',
  Expired: 'The pen has expired. The owner has to set a new end date.',
  CoinNotListed: 'This coin is not on the pen’s list.',
  NotAHookitCoin: 'Hookit’s factory does not know this coin.',
  TooManyCoins: 'A pen can hold at most 24 different coins.',
  OverPerBuy: 'More ETH than one buy may use.',
  OverPerDay: 'This would go over today’s limit.',
  LossLimitReached: 'The loss limit is reached, so buying has stopped.',
  SaleTooFarBelowCost: 'The sale pays too far below what the pen paid. Only the owner can sell at this price.',
  NeedsMinOut: 'The trade paid less than the minimum.',
  NeedsNote: 'Every trade needs a reason of 1 to 160 bytes.',
  BadLimits: 'These limits do not fit together.',
  BadInput: 'The agent address must differ from yours, and the name must be 1 to 40 characters.',
  ZeroAmount: 'The amount is zero.',
  QuantumLocked: 'This needs the owner’s recovery code as well as the wallet.',
  QuantumKeyMissing: 'This pen has no owner’s quantum key.',
  QuantumLeafSpent: 'This one-time quantum signature was already used. Try again to sign with the next one.',
  QuantumSignatureWrong: 'The quantum signature does not match this pen’s key.',
  QuantumTooLate: 'The quantum signature is too old. Sign again.',
  BadQuantumKey: 'This quantum key is incomplete.',
  BadSealedNote: 'The sealed note is too long.',
  UnlockNotReady: 'The seven days are not over, or nobody asked for the unlock.',
  TransferFailed: 'The transfer failed.',
  // the agents' contracts
  NotAgent: 'This key is not the agent of this purse.',
  TokenNotAllowed: 'This purse has no limit for this token, so it cannot spend it.',
  PayeeNotAllowed: 'The owner has not allowed payments to this address.',
  OverPerPayment: 'More than one payment may be.',
  NeedsMemo: 'Every payment needs a reason of 1 to 160 bytes.',
  NotRegistered: 'This agent is not in the directory.',
  NotYours: 'This is not yours to decide in this job.',
  WrongTime: 'It is too early or too late for this.',
  WrongState: 'The job is not at this step.',
}

export function plainError(e) {
  // Uniswap v4 wraps whatever a coin's hook refuses
  if (/0x90bfb865|WrappedError/.test(`${e?.message}`)) return 'The coin’s own rules refused this trade. Some allow one trade per block, cap the size, or limit who may buy.'
  const found = e?.walk?.((x) => x?.data?.errorName)
  const name = found?.data?.errorName
  if (name && PLAIN[name]) return PLAIN[name]
  if (e?.walk?.((x) => x?.name === 'UserRejectedRequestError')) return 'You declined it in your wallet.'
  if (/insufficient funds|exceeds the balance/i.test(e?.message ?? '')) return 'Not enough ETH for this and the network fee.'
  return e?.shortMessage ?? e?.message ?? String(e)
}
