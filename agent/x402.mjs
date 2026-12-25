// Paying for a web address, and selling one, with x402 version 2 (scheme "exact", USDC on Ink, EIP-3009).
// https://github.com/x402-foundation/x402
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { getAddress, isAddress, parseAbi, toHex } from 'viem'
import { createHash, randomBytes } from 'node:crypto'
import { MONEY, readMoney, showMoney } from '../shared/agents.js'
import { ink } from '../shared/ink.js'
import { office } from './office.mjs'
import { Plain } from './plain.mjs'
import { explain } from './core.mjs'

const NETWORK = `eip155:${ink.id}`, USDC = MONEY.USDC, MOST = 1_000_000
const pack = (x) => Buffer.from(JSON.stringify(x)).toString('base64')
const unpack = (text) => { try { return JSON.parse(Buffer.from(text ?? '', 'base64').toString('utf8')) } catch { return null } }
const authorizationAbi = parseAbi(['function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)'])
const TYPES = { TransferWithAuthorization: [['from', 'address'], ['to', 'address'], ['value', 'uint256'], ['validAfter', 'uint256'], ['validBefore', 'uint256'], ['nonce', 'bytes32']].map(([name, type]) => ({ name, type })) }
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()

const hash = (x) => createHash('sha256').update(x).digest('hex')
export async function bodyOf(r, most = MOST) {
  const parts = []; let size = 0
  for await (const p of r.body ?? []) { size += p.length; if (size > most) throw new Plain(`The answer is larger than ${most / 1000} KB.`); parts.push(p) }
  return Buffer.concat(parts).toString('utf8')
}

/**
 * Fetches a web address and pays for it if it asks. From the purse when there is one, else from the agent's wallet.
 * `max` is the most this call may cost, in USDC. `local` allows http://localhost, for trying things out.
 */
export async function buy(url, { max = '0.05', reason, send = false, local = false, desk = office() } = {}) {
  const u = URL.canParse(url) ? new URL(url) : null
  if (!u || !(u.protocol === 'https:' || (local && u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)))) throw new Plain('Give a web address that starts with https://')
  const ask = (headers = {}) => fetch(u, { headers, redirect: 'error', signal: AbortSignal.timeout(60_000) }).catch((e) => { throw new Plain(`${u.host} did not answer: ${e.cause?.message ?? e.message}`) })
  const first = await ask()
  if (first.status !== 402) return { url, status: first.status, paid: null, body: await bodyOf(first) }
  const wants = unpack(first.headers.get('payment-required')), limit = readMoney(max).amount
  const offer = wants?.x402Version === 2 && wants.accepts?.find((a) => a.scheme === 'exact' && a.network === NETWORK && same(a.asset, USDC.address) && (a.extra?.assetTransferMethod ?? 'eip3009') === 'eip3009' && isAddress(a.payTo ?? '') && /^\d{1,30}$/.test(a.amount))
  if (!offer) throw new Plain('This address wants a payment, but not one we can make: USDC on Ink with x402 version 2.')
  const amount = BigInt(offer.amount), price = showMoney(amount, USDC.address), payTo = getAddress(offer.payTo)
  if (amount > limit) throw new Plain(`It costs ${price}, more than the ${max} USDC you allow.`)
  const now = Math.floor(Date.now() / 1000), lasts = Math.min(Math.max(Number(offer.maxTimeoutSeconds) || 60, 60), 3600)
  const auth = { from: desk.purse ? getAddress(desk.purse) : desk.me().address, to: payTo, value: amount, validAfter: 0n, validBefore: BigInt(now + lasts), nonce: toHex(randomBytes(32)) }
  const bill = { url, price, to: payTo, paidFrom: desk.purse ? 'purse' : 'wallet', about: String(wants.resource?.description ?? '').slice(0, 300) }
  let signature = `0x${'00'.repeat(65)}`, authorized = null
  if (desk.purse) authorized = await desk.fromPurse('authorize', [USDC.address, payTo, amount, auth.validAfter, auth.validBefore, auth.nonce, desk.because(reason ?? `x402: ${u.host}${u.pathname}`.slice(0, 150))], send)
  if (!send) return { ...bill, paid: null, sent: false, note: 'Dry run. Nothing was paid.' }
  if (!desk.purse) signature = await desk.me().signTypedData({ domain: { name: USDC.name, version: USDC.version, chainId: ink.id, verifyingContract: USDC.address }, types: TYPES, primaryType: 'TransferWithAuthorization', message: auth })
  const { from, to, value, validAfter, validBefore, nonce } = auth
  const second = await ask({ 'payment-signature': pack({ x402Version: 2, resource: wants.resource, accepted: offer, payload: { signature, authorization: { from, to, value: `${value}`, validAfter: `${validAfter}`, validBefore: `${validBefore}`, nonce } } }) })
  const receipt = unpack(second.headers.get('payment-response')), body = await bodyOf(second)
  if (!second.ok) throw new Plain(`${u.host} answered ${second.status} after we allowed the payment${receipt?.errorReason ? ` (${String(receipt.errorReason).slice(0, 100)})` : ''}. It can still collect ${price} until ${new Date(Number(validBefore) * 1000).toISOString()}.`)
  desk.keep?.('bought an answer', { url, price, to: payTo, paidFrom: bill.paidFrom, tx: receipt?.transaction ?? null, answerSha256: hash(body) })
  return { ...bill, paid: price, sent: true, authorizedIn: authorized?.tx ?? null, tx: receipt?.transaction ?? null, status: second.status, body }
}

/** The seller's side: checks a payment, gives the answer, collects the money. */
export function seller({ desk, payTo }) {
  const open = new Set()
  const need = (item, url, error) => ({ x402Version: 2, error, resource: { url, description: item.about ?? '', mimeType: item.type ?? 'application/json' }, accepts: [offer(item)] })
  const offer = (item) => ({ scheme: 'exact', network: NETWORK, amount: `${readMoney(item.price).amount}`, asset: USDC.address, payTo, maxTimeoutSeconds: 120, extra: { assetTransferMethod: 'eip3009', name: USDC.name, version: USDC.version } })
  const refuse = (item, url, why, payer) => ({ status: 402, headers: { 'payment-required': pack(need(item, url, why)), ...(payer && { 'payment-response': pack({ success: false, errorReason: why, transaction: '', network: NETWORK, payer }) }) }, body: JSON.stringify({ error: why }) })
  return async function serve(item, url, header, make) {
    if (!header) return refuse(item, url, 'PAYMENT-SIGNATURE header is required')
    const p = unpack(header), a = p?.payload?.authorization, want = offer(item), now = Math.floor(Date.now() / 1000)
    if (p?.x402Version !== 2 || !a || !['from', 'to'].every((k) => isAddress(a[k] ?? '')) || !['value', 'validAfter', 'validBefore'].every((k) => /^\d{1,30}$/.test(a[k])) || !/^0x[0-9a-f]{64}$/i.test(a.nonce) || !/^0x([0-9a-f]{2}){1,4096}$/i.test(p.payload.signature)) return { status: 400, headers: {}, body: '{"error":"invalid_payload"}' }
    if (p.accepted?.scheme !== 'exact' || p.accepted.network !== NETWORK || !same(p.accepted.asset, USDC.address) || !same(a.to, payTo) || a.value !== want.amount) return refuse(item, url, 'invalid_payment_requirements', a.from)
    if (Number(a.validAfter) > now || Number(a.validBefore) < now + 10) return refuse(item, url, 'invalid_exact_evm_payload_authorization_valid_before', a.from)
    const id = `${a.from}${a.nonce}`.toLowerCase()
    if (open.has(id) || open.size >= 50) return refuse(item, url, 'payment_in_progress', a.from)
    open.add(id)
    try {
      const request = { address: USDC.address, abi: authorizationAbi, functionName: 'transferWithAuthorization', args: [getAddress(a.from), payTo, BigInt(a.value), BigInt(a.validAfter), BigInt(a.validBefore), a.nonce, p.payload.signature] }
      // a purse's authorization can be a block ahead of the node we ask
      for (let i = 0; ; i++) { try { await desk.write(request, false); break } catch (e) { if (i === 2) return refuse(item, url, `invalid_exact_evm_payload: ${explain(e)}`.slice(0, 200), a.from); await new Promise((r) => setTimeout(r, 1000)) } }
      const made = await make() // before collecting, so that a broken shop charges nothing
      let paid
      try { paid = await desk.write(request, true) } catch (e) { return refuse(item, url, `settlement_failed: ${explain(e)}`.slice(0, 200), a.from) }
      desk.keep?.('sold an answer', { url, price: showMoney(BigInt(a.value), USDC.address), from: a.from, tx: paid.tx, answerSha256: hash(made.body) })
      return { status: 200, headers: { 'content-type': made.type, 'payment-response': pack({ success: true, transaction: paid.tx, network: NETWORK, payer: a.from }) }, body: made.body, paid: { from: a.from, amount: showMoney(BigInt(a.value), USDC.address), tx: paid.tx } }
    } finally { open.delete(id) }
  }
}

/**
 * A small shop: { "payTo": "0x…", "items": { "/signal": { "price": "0.01", "about": "…", "file": "signal.json" } } }
 * An item is a file, or a "url" of your own program that is asked again for every sale.
 */
export async function openShop(config, { port = 4190, host = '127.0.0.1', desk = office(), log = console.log } = {}) {
  const items = Object.entries(config?.items ?? {})
  if (!items.length) throw new Plain('The shop needs "items", such as {"/signal": {"price": "0.01", "file": "signal.json"}}.')
  for (const [path, i] of items) {
    if (!/^\/[\w./-]{1,100}$/.test(path) || path === '/.well-known/x402') throw new Plain(`${path} is not a path we can sell.`)
    try { readMoney(i.price) } catch (e) { throw new Plain(`${path}: ${e.message}`) }
    if (!i.file === !i.url) throw new Plain(`${path}: give either a "file" or a "url".`)
  }
  const payTo = getAddress(config.payTo ?? desk.me().address), sell = seller({ desk, payTo }), shelf = new Map(items)
  const make = async (item, search) => {
    if (item.file) return { type: item.type ?? 'application/json', body: readFileSync(item.file) }
    const to = new URL(item.url); if (search) to.search = search
    const r = await fetch(to, { signal: AbortSignal.timeout(30_000) })
    if (!r.ok) throw new Plain(`The program behind this item answered ${r.status}.`)
    return { type: r.headers.get('content-type') ?? 'application/json', body: Buffer.from(await r.arrayBuffer()) }
  }
  const server = createServer(async (req, res) => {
    const say = (status, headers, body) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'access-control-expose-headers': 'payment-required, payment-response', ...headers }); res.end(body) }
    try {
      const url = new URL(req.url, 'http://x'), item = shelf.get(url.pathname)
      if (req.method !== 'GET') return say(405, {}, '{"error":"Only GET"}')
      if (url.pathname === '/' || url.pathname === '/.well-known/x402') return say(200, {}, JSON.stringify({ x402Version: 2, network: NETWORK, payTo, items: items.map(([path, i]) => ({ path, price: `${i.price} USDC`, about: i.about ?? '' })) }))
      if (!item) return say(404, {}, '{"error":"Not for sale here"}')
      const where = `${config.site ?? `http://${req.headers.host}`}${url.pathname}`, r = await sell(item, where, req.headers['payment-signature'], () => make(item, url.search))
      if (r.paid) log(`Sold ${url.pathname} for ${r.paid.amount} to ${r.paid.from}: ${r.paid.tx}`)
      say(r.status, r.headers, r.body)
    } catch (e) { log(`${req.url}: ${explain(e)}`); if (!res.headersSent) say(500, {}, '{"error":"The shop had a problem. You were not charged."}') }
  })
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, host, ok) })
  return { port: server.address().port, payTo, close: () => server.close() }
}
