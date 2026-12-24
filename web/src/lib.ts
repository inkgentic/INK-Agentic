import { useEffect, useState, useCallback, useSyncExternalStore } from 'react'
import { createWalletClient, custom, http, formatEther, toHex, type Address, type Hex, type PublicClient, type WalletClient } from 'viem'
import { deadline, encodeOwnerCall, ink, penAbi, reader, plainError, roomy } from '../../shared/ink.js'
import { fromCode, hasKey, LEAVES, ownerDigest, publicKey, signingKey } from '../../shared/quantum.js'
import { hexToBytes } from '../../shared/bytes.js'

export type Config = { hub: Address | null; rpc: string; demo: boolean; listKey: string | null }
export type Coin = { address: Address; factory: Address; launchId: number; name: string; symbol: string; image: string | null; marketCap: number; liquidity: number; volume24h: number; change24h: number; trades24h: number; launchedAt: number; rules: string[] }
export type Limits = { perBuy: bigint; perDay: bigint; maxLoss: bigint; maxSaleLossBps: number; expiry: number }
export type KeyState = { id: Hex; next: number; root: Hex }
export type PenCoin = { coin: Address; listed: boolean; factory: Address; launchId: bigint; held: bigint; cost: bigint; balance: bigint }
export type Snapshot = { owner: Address; writer: Address; name: string; capped: boolean; limits: Limits; ethBalance: bigint; leftToday: bigint; totalBought: bigint; totalSold: bigint; booked: bigint; lineCount: bigint; writerKey: KeyState; ownerKey: KeyState; unlockAt: bigint; readerKeyAt: Address; coins: PenCoin[] }
export type Line = { at: number; kind: number; coin: Address; ethAmount: bigint; coinAmount: bigint; result: bigint; quantum: boolean; sealedNote: Address; note: string }

// one small store: configuration and wallet
type State = { config: Config | null; configError: string | null; client: PublicClient | null; account: Address | null; wallet: WalletClient | null; provider: any }
let state: State = { config: null, configError: null, client: null, account: null, wallet: null, provider: null }
const subs = new Set<() => void>()
const set = (s: Partial<State>) => { state = { ...state, ...s }; subs.forEach((f) => f()) }
export const useApp = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => state)

export async function boot() {
  try {
    const config: Config = await fetch('/api/config').then((r) => { if (!r.ok) throw new Error(); return r.json() })
    set({ config, client: reader(config.rpc) as PublicClient })
  } catch { set({ configError: 'The site could not load its settings. Reload the page to try again.' }) }
}

// wallets announce themselves (EIP-6963)
export type Found = { info: { uuid: string; name: string; icon: string }; provider: any }
const found = new Map<string, Found>()
window.addEventListener('eip6963:announceProvider', (e: any) => { found.set(e.detail.info.uuid, e.detail) })
window.dispatchEvent(new Event('eip6963:requestProvider'))
export function wallets(): Found[] {
  const list = [...found.values()], w = window as any
  if (!list.length && w.ethereum) list.push({ info: { uuid: 'injected', name: 'Browser wallet', icon: '' }, provider: w.ethereum })
  return list
}
export async function connect(w: Found) {
  const [account] = await w.provider.request({ method: 'eth_requestAccounts' })
  w.provider.on?.('accountsChanged', ([a]: Address[]) => (a ? use(w.provider, a) : disconnect()))
  use(w.provider, account)
}
const use = (provider: any, account: Address) => set({ provider, account, wallet: createWalletClient({ account, chain: ink, transport: custom(provider) }) })
export const disconnect = () => set({ provider: null, account: null, wallet: null })
export function connectDemo() {
  // the fork's own test wallet; it exists only on this computer
  const account = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address
  set({ account, provider: null, wallet: createWalletClient({ account, chain: ink, transport: http(state.config!.rpc) }) })
}
async function onInk() {
  const { provider } = state
  if (!provider) return
  const id = await provider.request({ method: 'eth_chainId' })
  if (Number(id) === ink.id) return
  const chainId = `0x${ink.id.toString(16)}`
  try { await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] }) }
  catch (e: any) {
    if (e?.code !== 4902 && e?.data?.originalError?.code !== 4902) throw e
    await provider.request({ method: 'wallet_addEthereumChain', params: [{ chainId, chainName: 'Ink', nativeCurrency: ink.nativeCurrency, rpcUrls: ink.rpcUrls.default.http, blockExplorerUrls: [ink.blockExplorers.default.url] }] })
  }
}
/** Rehearse, ask the wallet, wait for the chain. */
export async function send(request: any) {
  const { client, wallet, account } = state
  if (!client || !wallet || !account) throw new Error('Connect a wallet first.')
  await onInk()
  const { request: ready } = await client.simulateContract({ account, ...request })
  const gas = roomy(await client.estimateContractGas(ready as any))
  return settled(await wallet.writeContract({ ...ready, gas } as any))
}

// The owner's recovery code stays in this tab's memory only.
const codes = new Map<string, Uint8Array>()
export const secretOf = (pen: string) => codes.get(pen.toLowerCase())
export const keepSecret = (pen: string, master: Uint8Array) => { codes.set(pen.toLowerCase(), master) }
export async function enterCode(pen: string, k: KeyState, code: string) {
  const master = fromCode(code), key = await signingKey(master, hexToBytes(k.id.slice(2)))
  if (publicKey(key).root !== k.root) throw new Error('This code belongs to another pen.')
  keepSecret(pen, master)
}
/** A leaf must sign once, also when a transaction never arrives, so it is noted down before it is used. */
const leafName = (id: string) => `inkgentic-leaf-${id}`
export const firstLeaf = (id: string) => localStorage.setItem(leafName(id), '0')
async function takeLeaf(k: KeyState) {
  const run = () => {
    const known = localStorage.getItem(leafName(k.id))
    // another browser may have signed something that never arrived: leave a gap
    const leaf = known === null ? k.next + 16 : Math.max(Number(known), k.next)
    if (leaf >= LEAVES) throw new Error('This recovery code has used all its signatures. Ask for the seven-day unlock.')
    localStorage.setItem(leafName(k.id), String(leaf + 1))
    if (localStorage.getItem(leafName(k.id)) !== String(leaf + 1)) throw new Error('This browser does not keep data, so it cannot sign safely. Use a normal window.')
    return leaf
  }
  return navigator.locks ? navigator.locks.request('inkgentic-leaf', run) : run()
}
const WALLET_IS_ENOUGH = ['capOn', 'unlistCoin', 'askUnlock', 'finishUnlock']
/** An owner action. A pen with a quantum lock also gets a signature from the recovery code. */
export async function ownerSend(pen: Address, functionName: string, args: unknown[] = []) {
  const [id, next, root] = (await state.client!.readContract({ address: pen, abi: penAbi as any, functionName: 'ownerKey' })) as [Hex, number, Hex]
  if (!hasKey({ root }) || WALLET_IS_ENOUGH.includes(functionName)) return send({ address: pen, abi: penAbi, functionName, args })
  const master = secretOf(pen)
  if (!master) throw new Error('This pen has a quantum lock. Enter your recovery code first.')
  const data = encodeOwnerCall(functionName, args), until = deadline(), key = await signingKey(master, hexToBytes(id.slice(2)))
  const sig = key.sign(await takeLeaf({ id, next, root }), ownerDigest({ chainId: ink.id, pen, data, deadline: until }))
  return send({ address: pen, abi: penAbi, functionName: 'asOwner', args: [data, until, toHex(sig)] })
}
export async function sendRaw(tx: any) {
  await onInk()
  const { client, account } = state
  // Wallets only say "fee estimation failed" when the balance is empty, so look first and bring our own estimate.
  const [balance, price, gas] = await Promise.all([client!.getBalance({ address: account! }), client!.getGasPrice(), client!.estimateGas({ account: account!, ...tx, stateOverride: [{ address: account!, balance: 10n ** 18n }] })])
  if (balance < gas * price * 2n) throw new Error(`This wallet has ${eth(balance, 6)} ETH on Ink, too little for the network fee. Send it about 0.001 ETH on the Ink network.`)
  return settled(await state.wallet!.sendTransaction({ account: account!, chain: ink, ...tx, gas: roomy(gas) }))
}
async function settled(hash: `0x${string}`) {
  const receipt = await state.client!.waitForTransactionReceipt({ hash, timeout: 90_000 })
  if (receipt.status !== 'success') throw new Error('The network refused the transaction. Nothing changed.')
  return receipt
}

export function useLoad<T>(run: () => Promise<T>, deps: unknown[], every = 0) {
  const [s, setS] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true })
  const [n, setN] = useState(0)
  useEffect(() => {
    let on = true
    const go = () => run().then((data) => on && setS({ data, loading: false }), (e) => on && setS((o) => ({ ...o, error: plainError(e), loading: false })))
    go()
    const t = every ? setInterval(() => { if (!document.hidden) go() }, every) : 0
    return () => { on = false; clearInterval(t) }
  }, [...deps, n])
  return { ...s, reload: useCallback(() => setN((x) => x + 1), []) }
}
export function useAct() {
  const [s, setS] = useState<{ busy: string | null; error: string | null }>({ busy: null, error: null })
  const act = async (label: string, run: () => Promise<unknown>) => {
    setS({ busy: label, error: null })
    try { await run(); setS({ busy: null, error: null }) } catch (e) { setS({ busy: null, error: plainError(e) }) }
  }
  return { ...s, act }
}

let coinsOnce: Promise<Coin[]> | null = null
export const loadCoins = () => (coinsOnce ??= fetch('/api/coins').then(async (r) => {
  const body = await r.text(), j = JSON.parse(body)
  if (!r.ok) throw new Error(j.error)
  if (state.config?.listKey) {
    const [{ verifyList }, k] = await Promise.all([import('../../shared/listing.js'), fetch('/api/key').then((x) => x.json())])
    if (verifyList({ body, signature: r.headers.get('x-inkgentic-signature') ?? '', publicKey: k.publicKey }) !== state.config.listKey) throw new Error('The signature on the coin list is wrong, so the list is not shown.')
  }
  return j.coins as Coin[]
}).catch((e) => { coinsOnce = null; throw e }))

export function go(to: string) { history.pushState(null, '', to); window.dispatchEvent(new Event('popstate')); window.scrollTo(0, 0); const id = to.split('#')[1]; if (id) setTimeout(() => document.getElementById(id)?.scrollIntoView()) }
export function usePath() {
  return useSyncExternalStore((f) => { window.addEventListener('popstate', f); return () => window.removeEventListener('popstate', f) }, () => location.pathname + location.search)
}

const nf = (o: Intl.NumberFormatOptions) => new Intl.NumberFormat('en-US', o)
export const eth = (v: bigint, digits = 4) => { const n = Number(formatEther(v)); return n !== 0 && Math.abs(n) < 10 ** -digits ? `${n < 0 ? '-' : ''}<${10 ** -digits}`.replace('-<', '>-') : nf({ maximumFractionDigits: digits }).format(n) }
export const signed = (v: bigint, digits = 5) => (v > 0n ? '+' : '') + eth(v, digits)
export const compact = (n: number) => nf({ notation: 'compact', maximumFractionDigits: 1 }).format(n)
export const usd = (n: number) => `$${compact(n)}`
export const pct = (n: number) => `${n > 0 ? '+' : ''}${nf({ maximumFractionDigits: 1 }).format(n)}%`
export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`
export const day = (s: number) => new Date(s * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
export const when = (s: number) => new Date(s * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
export const RULES: Record<string, string> = { antiSnipe: 'Early-buy tax', backedFloor: 'Backed floor', antiMev: 'One trade per block', maxTx: 'Size cap', dynamicFees: 'Changing fee', buybackVesting: 'Creator vesting', autoBurn: 'Burns', deepenLps: 'Deepens pool', holderAirdrop: 'Pays holders', hookToCreator: 'Tax to creator', creatorShareToHook: 'Creator fee to hook', customHook: 'Custom hook' }
