import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { PLAIN } from '../shared/ink.js'
/** An error whose text is meant for the person reading it. */
export class Plain extends Error {}
/** The contract's refusal, said by our own code. */
export const refusal = (name) => Object.assign(new Plain(PLAIN[name]), { refusal: name })
export const home = (env = process.env) => env.INKGENTIC_HOME || join(homedir(), '.inkgentic')
/** Writes a file so that a crash leaves the old one or the new one, never half of each. */
export function writeWhole(path, text) {
  mkdirSync(dirname(path), { recursive: true })
  const next = `${path}.${process.pid}.new`
  writeFileSync(next, text, { mode: 0o600 }); renameSync(next, path)
}
