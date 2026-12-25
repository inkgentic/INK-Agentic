type Hex = `0x${string}`
export type Trade = { coin: string; amount: string; reason: string; privateNote?: string; slippagePct?: number; dryRun?: boolean }
export type Done = { side: 'buy' | 'sell'; symbol: string; pay: string; expect: string; atLeast: string; sent: boolean; tx?: string; practice?: boolean }
export type Status = { pen: string; practice: boolean; name: string; stopped: boolean; expires: string; ethInPen: string; mostPerBuyEth: string; leftTodayEth: string; bookedResultEth: string; trades: number; holdings: { symbol: string; address: Hex; canBuy: boolean; held: string; paidEth: string; sellsNowForEth: string | null; resultPct: number | null }[]; [more: string]: unknown }
export type Agent = { pen: string; practice: boolean; status(): Promise<Status>; ledger(take?: number): Promise<Record<string, unknown>[]>; check(coin: string, eth?: string): Promise<Record<string, unknown>>; trade(side: 'buy' | 'sell', trade: Trade): Promise<Done> }
export type Coin = { address: Hex; factory: Hex; launchId: number; name: string; symbol: string; image: string | null; marketCap: number; liquidity: number; volume24h: number; change24h: number; trades24h: number; launchedAt: number; rules: string[] }
export type Candle = { t: number; o: number; h: number; l: number; c: number }
export type Test = { from: number; to: number; hours: number; startEth: number; endEth: number; resultPct: number; holdPct: number; worstDropPct: number; buys: number; sales: number; salesWithProfit: number; refused: Record<string, number>; trades: { t: number; side: 'buy' | 'sell'; coin: string; eth: number; coins: number; result: number; reason: string }[]; curve: { t: number; value: number }[] }
/** INKGENTIC_PEN is a pen's address, or "practice" for pretend money. */
export function connect(env?: Record<string, string | undefined>): Agent
export function newPractice(options: { name?: string; eth?: string; coins: Coin[]; perBuy?: string; perDay?: string; maxLoss?: string; maxSaleLossPct?: number; days?: number; replace?: boolean }, env?: Record<string, string | undefined>): unknown
export function listPractice(env?: Record<string, string | undefined>): string[]
export function readPlan(json: unknown): Record<string, any>
export function runner(agent: Agent, plan: Record<string, any>, options?: { mode?: 'rehearse' | 'ask' | 'send'; log?: (line: string) => void; approve?: (trade: Record<string, unknown>) => Promise<boolean>; propose?: (facts: Record<string, unknown>) => Promise<any>; record?: (kind: string, data: Record<string, unknown>) => void }): { round(): Promise<void> }
export function backtest(plan: Record<string, any>, series: Record<string, Candle[]>, options?: { eth?: number; costPct?: Record<string, number>; limits?: Record<string, number> }): Test
export function testPlan(options: { client: unknown; plan: unknown; days?: number; eth?: number; limits?: Record<string, number>; find(which: string): Promise<Coin>; prices(address: string, hours: number): Promise<Candle[]> }): Promise<Test>
export function fetchCoins(): Promise<Coin[]>
export function fetchCandles(address: string, hours?: number): Promise<Candle[]>
export function pickCoins(wanted: string[], list?: Coin[]): Promise<Coin[]>
export function signedCoins(site: string, pinnedKey?: string): Promise<{ signedBy: string; pinned: boolean; at: number; coins: Coin[] }>
export function watcher(pens: string[], options?: Record<string, unknown>): { look(): Promise<unknown> }
/** The key's fingerprint, or null when the signature is wrong. `body` is the raw request text. */
export function verifyAlert(x: { body: string; signature: string; publicKey: string }): string | null
export function verifyList(x: { body: string; signature: string; publicKey: string }): string | null
export function explain(error: unknown): string
export function verifyAnswer(x: { path: string; body: string; signature: string; publicKey: string }): string | null
type Env = Record<string, string | undefined>
export type Sent = { sent: boolean; tx?: string; note?: string; [more: string]: unknown }
export type Money = { amount: string; token?: 'USDC' | 'ETH' | 'USDT0' }
export type Office = {
  purse: Hex | null
  directory(take?: number): Promise<{ total: number; agents: Record<string, unknown>[] }>
  register(x: { name: string; url?: string; send?: boolean }): Promise<Sent>
  findAgent(which: string): Promise<Record<string, unknown> | null>
  purseStatus(take?: number): Promise<Record<string, unknown>>
  pay(x: Money & { to: string; reason: string; send?: boolean }): Promise<Sent>
  payPrivately(x: Money & { to: string; text?: string; reason?: string; send?: boolean }): Promise<Sent>
  message(x: { to: string; text: string; send?: boolean }): Promise<Sent>
  inbox(): Promise<{ id: number; at: string; saysItIsFrom: string; senderChecked: boolean; text: string; payment: { sent: string; oneTimeAddress: string; thereNow: string } | null }[]>
  collect(x: { to: string; id?: number; send?: boolean }): Promise<Record<string, unknown>>
  jobs(x?: { party?: string; take?: number }): Promise<Record<string, unknown>[]>
  hire(x: Money & { worker: string; judge?: string; brief: string; days?: number; reviewHours?: number; terms?: string; reason?: string; send?: boolean }): Promise<Sent & { job: number | null }>
  deliver(x: { id: number; link?: string; content?: string | Uint8Array; send?: boolean }): Promise<Sent>
  judge(x: { id: number; good: boolean; send?: boolean }): Promise<Sent>
  checkAgent(which: string): Promise<Background>
  note(text: string): { number: number; saved: true }
  receipts(take?: number): { number: number; at: string; kind: string; seal: string | null; [more: string]: unknown }[]
  seal(x?: { send?: boolean }): Promise<Sent & { receipts: number; root: string }>
  prove(number: number): Proof
  checkProof(proof: Proof | string): Promise<Checked>
  [more: string]: any
}
export type Background = { address: Hex; directory: Record<string, unknown> | null; transactionsSent: number; asWorker: Record<string, any>; asClient: Record<string, any>; hiredItself: number; warnings: string[]; note: string }
export type Proof = { what: 'INKgentic proof'; v: 1; chain: number; agent: Hex; seal: Hex; index: number; count: number; receipt: string; path: string[]; signature?: string }
export type Checked = { ok: true; agent: Hex; existedBefore: string; seal: Hex; number: number; of: number; quantumSignature: 'valid' | 'none' | 'unknown'; key?: string; receipt: Record<string, unknown>; note: string }
/** `client` is what `reader()` returns. */
export function background(client: unknown, address: string): Promise<Background>
export function checkProof(client: unknown, proof: Proof | string): Promise<Checked>
/** Follows the path only. It does not ask Ink, so it proves nothing by itself. */
export function readProof(proof: Proof | string): { p: Proof; root: string; receipt: Record<string, unknown> }
export function services(desk: Office, options?: { search?: string; local?: boolean }): Promise<{ asked: number; inDirectory: number; didNotAnswer: number; services: { url: string; price: string; about: string; seller: string; agent: Hex; paysTheAgentItself: boolean }[]; note: string }>
/** Reads INKGENTIC_KEY, INKGENTIC_QUANTUM and INKGENTIC_PURSE. Everything is a dry run until `send` is true. */
export function office(env?: Env): Office
export function buy(url: string, options?: { max?: string; reason?: string; send?: boolean; local?: boolean; desk?: Office }): Promise<Record<string, any>>
export function openShop(config: { payTo?: string; site?: string; items: Record<string, { price: string; about?: string; file?: string; url?: string; type?: string }> }, options?: { port?: number; host?: string; desk?: Office; log?: (line: string) => void }): Promise<{ port: number; payTo: string; close(): void }>
export const seller: any, toolkit: any, reader: any, report: any, toCsv: any, checkSender: any, openLetter: any, privateKeys: any, writeLetter: any
export const summary: any, decide: any, position: any, rebalance: any, compare: any, checkCoin: any, record: any, ranked: any, fromCard: any, toCard: any, unseal: any
export class Plain extends Error {}
