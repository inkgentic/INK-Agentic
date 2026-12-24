// One table of everything an agent did with money: the pen's trades and the purse's payments, oldest first.
import { formatEther, formatUnits, isAddress } from 'viem'
import { PURSE_KIND, moneyAt, purseAbi } from '../shared/agents.js'
import { RPC, reader } from '../shared/ink.js'
import { connect, describe } from './core.mjs'
import { Plain } from './plain.mjs'

export async function report(env = process.env) {
  const rows = []
  if (env.INKGENTIC_PEN) {
    const a = connect(env), lines = await a.lines(5000)
    for (const l of lines) { const c = await describe(a.client, l.coin); rows.push({ at: Number(l.at), book: 'pen', did: ['bought', 'sold', 'owner sold'][l.kind], amount: formatUnits(l.coinAmount, c.decimals), unit: c.symbol, eth: formatEther(l.ethAmount), resultEth: Number(l.kind) === 0 ? '' : formatEther(l.result), with: l.coin, reason: l.note }) }
  }
  if (isAddress(env.INKGENTIC_PURSE ?? '')) {
    const client = reader(env.INKGENTIC_RPC || RPC)
    for (let skip = 0; ; skip += 200) {
      const lines = await client.readContract({ address: env.INKGENTIC_PURSE, abi: purseAbi, functionName: 'lines', args: [BigInt(skip), 200n] })
      for (const l of lines) { const m = moneyAt(l.token); rows.push({ at: Number(l.at), book: 'purse', did: PURSE_KIND[l.kind], amount: m ? formatUnits(l.amount, m.decimals) : `${l.amount}`, unit: m?.symbol ?? l.token, eth: m?.symbol === 'ETH' ? formatEther(l.amount) : '', resultEth: '', with: l.to, reason: l.memo }) }
      if (lines.length < 200) break
    }
  }
  if (!env.INKGENTIC_PEN && !env.INKGENTIC_PURSE) throw new Plain('Set INKGENTIC_PEN or INKGENTIC_PURSE first.')
  return rows.sort((a, b) => a.at - b.at).map((r) => ({ ...r, at: new Date(r.at * 1000).toISOString() }))
}
// a spreadsheet would run a cell that starts with one of these, and coin names come from strangers
const cell = (x) => { let s = String(x); if (/^[=+@\t\r]|^-(?!\d)/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s }
export const toCsv = (rows) => [['at', 'book', 'did', 'amount', 'unit', 'eth', 'resultEth', 'with', 'reason'], ...rows.map((r) => [r.at, r.book, r.did, r.amount, r.unit, r.eth, r.resultEth, r.with, r.reason])].map((l) => l.map(cell).join(',')).join('\n')
