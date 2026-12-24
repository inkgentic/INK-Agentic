// Runs every test file at the same time against forks of one Ink block, whose state is in test/ink-block.json.gz.
// `--fresh` tests today's Ink instead (slow, a few minutes); add `--keep` to make that block the new snapshot.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { rpcCache } from './rpc-cache.mjs'
const cache = await rpcCache({ snapshot: true, fresh: process.argv.includes('--fresh') })
const files = readdirSync(new URL('../test/', import.meta.url)).filter((f) => f.endsWith('.test.mjs')).map((f) => `test/${f}`)
// on GitHub, put the reason of each failure on the run's page, where it can be read without opening the log
const report = 'node_modules/.cache/failures.tap', onGithub = !!process.env.GITHUB_ACTIONS
const reporters = onGithub ? ['--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=tap', `--test-reporter-destination=${report}`] : []
if (onGithub) mkdirSync('node_modules/.cache', { recursive: true })
const annotate = () => { if (onGithub && existsSync(report)) for (const part of readFileSync(report, 'utf8').split(/^\s*(?=not ok )/m).slice(1, 9)) console.log(`::error::${part.slice(0, 1500).replaceAll('%', '%25').replaceAll('\r', '').replaceAll('\n', '%0A')}`) }
const child = spawn(process.execPath, ['--test', ...reporters, '--test-timeout=400000', '--test-concurrency=8', ...files], { stdio: 'inherit', env: { ...process.env, INK_RPC: cache.url, INK_BLOCK: String(cache.block), INK_TIME: String((await cache.time()) + 2) } })
child.on('exit', (code) => { if (code) annotate(); if (code === 0 && process.argv.includes('--keep')) cache.keep(); console.log(`Ink block ${cache.block}, ${cache.fetched} reads from the network, slowest`, cache.slowest); cache.close(); process.exit(code ?? 1) })
