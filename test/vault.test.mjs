import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lockEnv, openVault, sealVault, unlock, vaultPath } from '../agent/vault.mjs'
const dir = mkdtempSync(join(tmpdir(), 'inkgentic-vault-')), env = { INKGENTIC_HOME: dir }, file = join(dir, '.env'), pass = 'correct horse battery'
after(() => rmSync(dir, { recursive: true, force: true }))
test('keys move from .env into the vault, and everything else stays', async () => {
  writeFileSync(file, '# mine\nINKGENTIC_PEN=0xabc\r\nINKGENTIC_KEY=0x11\nexport INKGENTIC_QUANTUM="aa:bb"\nOTHER=1')
  assert.throws(() => lockEnv(file, 'short', env), /12 characters/); assert.match(readFileSync(file, 'utf8'), /0x11/, 'nothing is removed when locking fails')
  assert.deepEqual(lockEnv(file, pass, env), ['INKGENTIC_KEY', 'INKGENTIC_QUANTUM'])
  assert.equal(readFileSync(file, 'utf8'), '# mine\nINKGENTIC_PEN=0xabc\r\nOTHER=1')
  const raw = readFileSync(vaultPath(env), 'utf8'); assert.ok(!raw.includes('0x11') && !raw.includes('aa:bb'))
  writeFileSync(join(dir, 'pass'), `${pass}\n`)
  const now = { ...env, INKGENTIC_PASSPHRASE_FILE: join(dir, 'pass') }
  assert.equal(await unlock(now), true); assert.deepEqual([now.INKGENTIC_KEY, now.INKGENTIC_QUANTUM], ['0x11', 'aa:bb'])
})
test('a wrong passphrase or a changed file opens nothing, and another key never replaces the first', () => {
  assert.throws(() => openVault('wrong wrong wrong', env), /Wrong passphrase/)
  writeFileSync(file, 'INKGENTIC_KEY=0x22\n'); assert.throws(() => lockEnv(file, pass, env), /already holds another/); assert.match(readFileSync(file, 'utf8'), /0x22/)
  const v = JSON.parse(readFileSync(vaultPath(env), 'utf8')); v.box = `${v.box.slice(0, -2)}${v.box.endsWith('00') ? '11' : '00'}`; writeFileSync(vaultPath(env), JSON.stringify(v))
  assert.throws(() => openVault(pass, env), /damaged/); sealVault({ INKGENTIC_KEY: '0x33' }, pass, env); assert.equal(openVault(pass, env).INKGENTIC_KEY, '0x33')
})
