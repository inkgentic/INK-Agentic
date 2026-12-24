// Keeps the agent's keys encrypted on disk: scrypt turns a passphrase into a key for XChaCha20-Poly1305.
// Both are symmetric, so a quantum computer gains little against them; a weak passphrase is the real risk.
import { randomBytes, scryptSync } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js'
import { Plain, home, writeWhole } from './plain.mjs'

export const SECRETS = ['INKGENTIC_KEY', 'INKGENTIC_QUANTUM', 'ANTHROPIC_API_KEY', 'INKGENTIC_TELEGRAM_TOKEN', 'INKGENTIC_ALERT_SEED']
export const vaultPath = (env = process.env) => join(home(env), 'vault.json')
const KDF = { N: 2 ** 17, r: 8, p: 1 }
const aad = Buffer.from('INKgentic vault v1')
const derive = (passphrase, salt, { N, r, p }) => scryptSync(passphrase.normalize('NFKC'), salt, 32, { N, r, p, maxmem: 300 * N * r })

export function sealVault(secrets, passphrase, env) {
  if (passphrase.length < 12) throw new Plain('Use a passphrase of at least 12 characters. Four or more random words work well.')
  const salt = randomBytes(16), nonce = randomBytes(24)
  const box = xchacha20poly1305(derive(passphrase, salt, KDF), nonce, aad).encrypt(Buffer.from(JSON.stringify(secrets)))
  writeWhole(vaultPath(env), JSON.stringify({ v: 1, kdf: 'scrypt', ...KDF, salt: salt.toString('hex'), nonce: nonce.toString('hex'), box: Buffer.from(box).toString('hex') }, null, 1))
  openVault(passphrase, env) // proves that it opens before anyone deletes the plain keys
}
export function openVault(passphrase, env) {
  const v = JSON.parse(readFileSync(vaultPath(env), 'utf8'))
  if (v.v !== 1 || !(v.N <= 2 ** 20) || v.r !== 8 || v.p !== 1) throw new Plain('This vault was made by another version.')
  try {
    return JSON.parse(Buffer.from(xchacha20poly1305(derive(passphrase, Buffer.from(v.salt, 'hex'), v), Buffer.from(v.nonce, 'hex'), aad).decrypt(Buffer.from(v.box, 'hex'))).toString('utf8'))
  } catch { throw new Plain('Wrong passphrase, or the vault file is damaged.') }
}

/** Asks without showing what is typed. */
export function ask(question) {
  const { stdin, stderr } = process
  if (!stdin.isTTY) throw new Plain('The vault needs its passphrase. Put it in a file only you can read and set INKGENTIC_PASSPHRASE_FILE to that file.')
  return new Promise((done, stop) => {
    let text = ''
    stderr.write(question); stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8')
    const end = () => { stdin.setRawMode(false); stdin.pause(); stdin.off('data', take); stderr.write('\n') }
    const take = (s) => {
      for (const ch of s) {
        if (ch === '\r' || ch === '\n') { end(); return done(text) }
        if (ch === '\u0003') { end(); return stop(new Plain('Stopped.')) }
        if (ch === '\u007f' || ch === '\b') text = text.slice(0, -1)
        else if (ch >= ' ') text += ch
      }
    }
    stdin.on('data', take)
  })
}
export const passphrase = async (env, question = 'Vault passphrase: ') => env.INKGENTIC_PASSPHRASE_FILE ? readFileSync(env.INKGENTIC_PASSPHRASE_FILE, 'utf8').trim() : ask(question)

/** Adds the vault's keys to `env` for this process. A key that is already set wins. */
export async function unlock(env = process.env) {
  if (!existsSync(vaultPath(env)) || env.INKGENTIC_KEY) return false
  for (const [k, v] of Object.entries(openVault(await passphrase(env), env))) env[k] ||= v
  return true
}

const line = (k) => new RegExp(`^[ \\t]*(?:export[ \\t]+)?${k}[ \\t]*=.*(?:\\r?\\n|$)`, 'gm')
/** Moves the secrets from .env into the vault. The other lines of .env stay as they are. */
export function lockEnv(file, passphrase, env) {
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '', found = {}
  for (const k of SECRETS) { const hit = text.match(line(k))?.at(-1); if (hit) found[k] = hit.slice(hit.indexOf('=') + 1).trim().replace(/^(["'])(.*)\1$/, '$2') }
  const kept = existsSync(vaultPath(env)) ? openVault(passphrase, env) : {}
  for (const k of ['INKGENTIC_KEY', 'INKGENTIC_QUANTUM']) if (kept[k] && found[k] && kept[k] !== found[k]) throw new Plain(`The vault already holds another ${k}. Move that vault away first, so that no key is lost.`)
  if (!Object.keys(found).length) throw new Plain(`There are no keys in ${file} to lock.`)
  sealVault({ ...kept, ...found }, passphrase, env)
  writeWhole(file, SECRETS.reduce((t, k) => t.replace(line(k), ''), text))
  return Object.keys(found)
}
