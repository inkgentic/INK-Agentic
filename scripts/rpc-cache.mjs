// A small caching proxy in front of the Ink RPC. Forks are pinned to one block, so every answer is final:
// parallel test files share the same reads instead of each fetching thousands of storage slots.
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { RPC } from '../shared/ink.js'

const dir = new URL('../node_modules/.cache/inkgentic/', import.meta.url)
// One Ink block's answers, kept in the repository so that a clean checkout tests the same state, fast.
const SNAPSHOT = new URL('../test/ink-block.json.gz', import.meta.url)
const KEEP = 12 * 3600_000

async function upstream(body) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) })
      const j = await r.json()
      if ((r.ok && !j.error) || j.error?.code === -32601) return j // a method the RPC does not offer: asking again is no use
      if (i >= 4) return j
    } catch (e) { if (i >= 4) throw e }
    await new Promise((r) => setTimeout(r, 300 * 2 ** i))
  }
}

export async function rpcCache({ fresh = false, name = 'fork', snapshot = false } = {}) {
  const file = new URL(`${name}.json`, dir)
  let saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
  if (snapshot && !fresh) saved = JSON.parse(gunzipSync(readFileSync(SNAPSHOT)))
  else if (fresh || !saved || Date.now() - saved.at > KEEP) {
    const { result } = await upstream({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] })
    const old = saved
    saved = { at: Date.now(), block: Number(result) - 5, answers: {} }
    // The tests read mostly the same slots every time: fetch them for the new block side by side, 12 at a time.
    if (old) {
      const was = `"0x${old.block.toString(16)}"`, now = `"0x${saved.block.toString(16)}"`
      const keys = Object.keys(old.answers).filter((k) => k.includes(was)).map((k) => k.replace(was, now))
      await Promise.all(Array.from({ length: 12 }, async () => {
        for (let k; (k = keys.pop()); ) {
          const at = k.indexOf('[')
          const j = await upstream({ jsonrpc: '2.0', id: 1, method: k.slice(0, at), params: JSON.parse(k.slice(at)) }).catch(() => ({}))
          if (j.result !== undefined) saved.answers[k] = j.result
        }
      }))
    }
  }
  const waiting = new Map(), missing = new Map()
  let fetched = 0, slowest = [0, '']
  const save = () => { mkdirSync(dir, { recursive: true }); writeFileSync(file, JSON.stringify(saved)) }
  const autosave = setInterval(save, 5000).unref()
  const one = async (q) => {
    const key = q.method + JSON.stringify(q.params ?? [])
    if (saved.answers[key] !== undefined) return { jsonrpc: '2.0', id: q.id, result: saved.answers[key] }
    if (missing.has(q.method)) return { jsonrpc: '2.0', id: q.id, error: missing.get(q.method) }
    if (!waiting.has(key)) {
      fetched++
      waiting.set(key, upstream({ jsonrpc: '2.0', id: 1, method: q.method, params: q.params ?? [] }).finally(() => waiting.delete(key)))
    }
    const from = Date.now(), j = await waiting.get(key), took = Date.now() - from
    if (took > slowest[0]) slowest = [took, key.slice(0, 160), JSON.stringify(j.error ?? 'ok')]
    if (j.error?.code === -32601) missing.set(q.method, j.error)
    if (j.error) return { jsonrpc: '2.0', id: q.id, error: j.error }
    if (!/blockNumber|gasPrice|feeHistory|maxPriority/.test(q.method)) saved.answers[key] = j.result
    return { jsonrpc: '2.0', id: q.id, result: j.result }
  }
  const server = createServer(async (req, res) => {
    let s = ''
    for await (const c of req) s += c
    try {
      const q = JSON.parse(s)
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(Array.isArray(q) ? await Promise.all(q.map(one)) : await one(q)))
    } catch (e) { res.statusCode = 502; res.end(String(e)) }
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return {
    url: `http://127.0.0.1:${server.address().port}`, block: saved.block,
    /** Makes these answers the snapshot in the repository. */
    keep() { writeFileSync(SNAPSHOT, gzipSync(JSON.stringify(saved), { level: 9 })) },
    async time() { const j = await one({ id: 1, method: 'eth_getBlockByNumber', params: [`0x${saved.block.toString(16)}`, false] }); return Number(j.result.timestamp) },
    get fetched() { return fetched }, get slowest() { return slowest },
    close() { clearInterval(autosave); save(); server.close(); server.closeAllConnections() },
  }
}
