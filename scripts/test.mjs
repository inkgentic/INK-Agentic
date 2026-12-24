// Runs every test file at the same time against forks of one pinned Ink block. `--fresh` picks a new block.
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { rpcCache } from './rpc-cache.mjs'
const cache = await rpcCache({ fresh: process.argv.includes('--fresh') })
const files = readdirSync(new URL('../test/', import.meta.url)).filter((f) => f.endsWith('.test.mjs')).map((f) => `test/${f}`)
const child = spawn(process.execPath, ['--test', '--test-timeout=100000', '--test-concurrency=8', ...files], { stdio: 'inherit', env: { ...process.env, INK_RPC: cache.url, INK_BLOCK: String(cache.block) } })
child.on('exit', (code) => { console.log(`Ink block ${cache.block}, ${cache.fetched} reads from the network, slowest`, cache.slowest); cache.close(); process.exit(code ?? 1) })
