// The agents' contracts on Ink: directory, letterbox, jobs and purses. Used by the site, the server and the agent.
import { formatUnits, getAddress, isAddress, toHex, keccak256, encodeAbiParameters, erc20Abi, parseUnits, zeroAddress } from 'viem'
import { AGENTS, directoryAbi, jobsAbi, letterboxAbi, purseAbi, purseKeySlot, pursesAbi } from './agents-abi.js'
import { hexToBytes } from './bytes.js'
import { hasKey } from './quantum.js'
export { AGENTS, directoryAbi, jobsAbi, letterboxAbi, purseAbi, pursesAbi }

/** What a purse can hold here. `name` and `version` are the token's own EIP-712 domain. */
export const MONEY = {
  ETH: { symbol: 'ETH', address: zeroAddress, decimals: 18 },
  USDC: { symbol: 'USDC', address: '0x2D270e6886d130D724215A266106e6832161EAEd', decimals: 6, name: 'USDC', version: '2' },
  USDT0: { symbol: 'USDT0', address: '0x0200C29006150606B650577BBE7B6248F58470c1', decimals: 6 },
}
export const moneyAt = (address) => Object.values(MONEY).find((m) => m.address.toLowerCase() === address.toLowerCase())
export const showMoney = (amount, address) => { const m = moneyAt(address); return m ? `${formatUnits(amount, m.decimals)} ${m.symbol}` : `${amount} units of ${address}` }
export function readMoney(amount, symbol = 'USDC') {
  const m = MONEY[String(symbol).toUpperCase()]
  if (!m) throw new Error(`Use one of ${Object.keys(MONEY).join(', ')}.`)
  if (!/^\d*\.?\d+$/.test(String(amount)) || !(Number(amount) > 0)) throw new Error('Say an amount above 0, such as 0.05.')
  if ((String(amount).split('.')[1] ?? '').length > m.decimals) throw new Error(`${m.symbol} has ${m.decimals} decimals.`)
  return { ...m, amount: parseUnits(String(amount), m.decimals) }
}

export const purseDigest = ({ chainId, purse, data, deadline }) =>
  hexToBytes(keccak256(encodeAbiParameters(['string', 'uint256', 'address', 'bytes32', 'uint256'].map((type) => ({ type })), ['INKgentic purse v1', BigInt(chainId), purse, keccak256(data), deadline])).slice(2))

/** For a rehearsal: the purse as if it had no quantum key, so that asking does not use up a signature. */
export const withoutPurseKey = (purse) => [{ address: purse, stateDiff: [{ slot: toHex(purseKeySlot, { size: 32 }), value: toHex(0n, { size: 32 }) }] }]

/** Which of the four contracts are on this chain. Their addresses are hashes of their code, so code there is the right code. */
export async function present(client) {
  const names = Object.keys(AGENTS), codes = await Promise.all(names.map((n) => client.getCode({ address: AGENTS[n] })))
  return Object.fromEntries(names.map((n, i) => [n, { address: AGENTS[n], ok: !!codes[i] && codes[i] !== '0x' }]))
}

const time = (s) => (Number(s) ? new Date(Number(s) * 1000).toISOString() : null)
export const showEntry = (e) => ({ address: e.agent, name: e.name, url: e.url || null, since: time(e.since), changed: time(e.changed), retired: e.retired, canGetPrivate: e.keysAt !== zeroAddress })
export async function readDirectory(client, skip = 0, take = 50) {
  const of = (functionName, args) => client.readContract({ address: AGENTS.directory, abi: directoryAbi, functionName, args })
  const [total, list] = await Promise.all([of('count'), of('latest', [BigInt(skip), BigInt(take)])])
  return { total: Number(total), agents: list.map(showEntry) }
}
export async function readEntry(client, address) {
  const [e, keys] = await client.readContract({ address: AGENTS.directory, abi: directoryAbi, functionName: 'entryOf', args: [getAddress(address)] })
  return e.agent === zeroAddress ? null : { ...showEntry(e), keys }
}

export const JOB_STATE = ['open', 'delivered', 'paid', 'refunded']
export function showJob(id, j, now = Date.now() / 1000) {
  const judgeBy = j.deliveredAt ? Number(j.deliveredAt) + Number(j.reviewTime) : null, state = JOB_STATE[j.state]
  const late = state === 'open' ? now > Number(j.deliverBy) : state === 'delivered' && now > judgeBy
  return { id: Number(id), state, brief: j.brief, pays: showMoney(j.amount, j.token), client: j.client, worker: j.worker, judge: j.judge, opened: time(j.openedAt), deliverBy: time(j.deliverBy), delivered: time(j.deliveredAt), judgeBy: time(judgeBy), link: j.link || null, result: hasKey({ root: j.result }) ? j.result : null, terms: hasKey({ root: j.terms }) ? j.terms : null, next: late ? (state === 'open' ? 'Not delivered in time. Anyone can settle it: the client gets the money back.' : 'Not judged in time. Anyone can settle it: the worker gets paid.') : null }
}
export async function readJobs(client, { party = zeroAddress, skip = 0, take = 50 } = {}) {
  const [ids, list] = await client.readContract({ address: AGENTS.jobs, abi: jobsAbi, functionName: 'latest', args: [party, BigInt(skip), BigInt(take)] })
  return ids.map((id, i) => showJob(id, list[i]))
}

export const PURSE_KIND = ['paid', 'authorized', 'hidden payment', 'hired']
export async function readPurse(client, purse, take = 50) {
  const of = (functionName, args) => client.readContract({ address: purse, abi: purseAbi, functionName, args })
  const [s, lines] = await Promise.all([of('snapshot'), of('lines', [0n, BigInt(take)])])
  return { snap: s, lines, show: {
    purse, name: s.name, owner: s.owner, agent: s.agent, stopped: s.capped, expires: time(s.expiry), mayPay: s.payAnyone ? 'anyone' : s.payees,
    quantum: hasKey({ root: s.keyRoot }) ? { everyPaymentNeedsQuantumSignature: true, signaturesLeft: 1024 - s.keyNext } : null,
    money: s.tokens.map((t) => ({ token: moneyAt(t.token)?.symbol ?? t.token, has: showMoney(t.balance, t.token), mostPerPayment: showMoney(t.perPayment, t.token), leftToday: showMoney(t.leftToday, t.token) })),
    payments: Number(s.lineCount), latest: lines.map((l) => ({ at: time(l.at), did: PURSE_KIND[l.kind], amount: showMoney(l.amount, l.token), to: l.to, memo: l.memo })),
  } }
}
export const balanceOf = (client, token, who) => (token === zeroAddress ? client.getBalance({ address: who }) : client.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [who] }))
export const anAddress = (x, what = 'This') => { if (!isAddress(x ?? '')) throw new Error(`${what} is not an address on Ink.`); return getAddress(x) }
