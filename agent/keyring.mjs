// The agent's quantum-safe key. Each of its 1,024 leaves may sign only once, so the next free leaf is
// written to disk before a signature is made, under a lock that other processes on this computer respect.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, fsyncSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { hexToBytes } from '../shared/bytes.js'
import { LEAVES, publicKey, signingKey } from '../shared/quantum.js'

// The file sits in the home folder, not the current one: two files for one key could sign twice with one leaf.
const LOST = 64 // leaves to skip when the state file is gone, because we cannot know which were used

export function createKeyring(secret, file = join(homedir(), '.inkgentic', 'leaves.json'), { fresh = false } = {}) {
  const m = /^([0-9a-f]{32}):([0-9a-f]{64})$/i.exec(secret.trim())
  if (!m) throw new Error('INKGENTIC_QUANTUM is damaged. It has 32 characters, a colon and 64 characters.')
  const idHex = m[1].toLowerCase(), path = resolve(file), lock = `${path}.lock`
  const key = () => signingKey(hexToBytes(m[2]), hexToBytes(idHex))
  const read = () => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {})
  const write = (all) => {
    mkdirSync(dirname(path), { recursive: true })
    const fd = openSync(`${path}.new`, 'w', 0o600)
    writeFileSync(fd, JSON.stringify(all)); fsyncSync(fd); closeSync(fd)
    renameSync(`${path}.new`, path)
  }
  async function locked(run) {
    for (let i = 0; ; i++) {
      try { closeSync(openSync(lock, 'wx')); break } catch (e) {
        if (e.code !== 'EEXIST' && e.code !== 'EPERM') throw e
        try { if (Date.now() - statSync(lock).mtimeMs > 10_000) rmSync(lock, { force: true }) } catch {}
        if (i > 200) throw new Error(`Another agent holds ${lock}.`)
        await new Promise((r) => setTimeout(r, 50))
      }
    }
    try { return run() } finally { rmSync(lock, { force: true }) }
  }
  if (fresh) write({ ...read(), [idHex]: 0 })
  return {
    key,
    fits: (k) => k.id.slice(2).toLowerCase() === idHex,
    next: () => read()[idHex] ?? 0,
    /** `chainNext` is the first leaf the pen still accepts. */
    async sign(chainNext, message) {
      const leaf = await locked(() => {
        const all = read(), mine = all[idHex] ?? chainNext + LOST, take = Math.max(mine, chainNext)
        if (take >= LEAVES) throw new Error('This quantum key has used all its 1,024 signatures. Make new keys and give the owner the new card.')
        write({ ...all, [idHex]: take + 1 })
        return take
      })
      return (await key()).sign(leaf, message)
    },
    public: async () => publicKey(await key()),
  }
}
