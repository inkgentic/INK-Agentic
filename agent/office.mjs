// What an agent does with other agents: its entry in the directory, payments from a purse, letters and jobs.
// Nothing is sent unless `send` is true; without it the network only says whether it would accept.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createWalletClient, encodeFunctionData, erc20Abi, formatEther, hexToBytes, http, isAddress, keccak256, parseAbi, toHex, zeroAddress } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { AGENTS, MONEY, anAddress, balanceOf, directoryAbi, jobsAbi, letterboxAbi, moneyAt, present, purseAbi, purseDigest, readDirectory, readEntry, readJobs, readMoney, readPurse, showJob, showMoney, withoutPurseKey } from '../shared/agents.js'
import { RPC, deadline, ink, reader, roomy } from '../shared/ink.js'
import { hasKey } from '../shared/quantum.js'
import { MAX_TEXT, checkSender, openLetter, privateKeys, writeLetter } from '../shared/privacy.js'
import { background } from '../shared/background.js'
import { checkProof } from '../shared/receipts.js'
import { createKeyring } from './keyring.mjs'
import { Plain, home, writeWhole } from './plain.mjs'
import { receiptBook } from './receipts.mjs'

const NAMES = { directory: 'directory', letterbox: 'letterbox', jobs: 'jobs contract', purses: 'purses contract' }
const FEE_ORACLE = '0x420000000000000000000000000000000000000F'
const GAS_MONEY = 30_000_000_000_000n // 0.00003 ETH, at today's prices enough for many transfers on Ink

const KIND_OF = { pay: 0, authorize: 1, payHidden: 2, hire: 3 }, LOOP_SECONDS = 600

export function office(env = process.env) {
  const rpc = env.INKGENTIC_RPC || RPC, client = reader(rpc)
  const account = env.INKGENTIC_KEY ? privateKeyToAccount(env.INKGENTIC_KEY.startsWith('0x') ? env.INKGENTIC_KEY : `0x${env.INKGENTIC_KEY}`) : null
  const keyring = env.INKGENTIC_QUANTUM ? createKeyring(env.INKGENTIC_QUANTUM, env.INKGENTIC_STATE || undefined) : null
  const walletOf = (a) => createWalletClient({ account: a, chain: ink, transport: http(rpc) })
  const me = () => account ?? (() => { throw new Plain('Set INKGENTIC_KEY to the agent’s own key, or make one with new-key.') })()
  const mine = () => { if (!keyring) throw new Plain('Private payments and messages need INKGENTIC_QUANTUM. Make keys with new-key.'); return privateKeys(hexToBytes(`0x${env.INKGENTIC_QUANTUM.trim().split(':')[1]}`)) }
  const purse = isAddress(env.INKGENTIC_PURSE ?? '') ? env.INKGENTIC_PURSE : null
  const myPurse = () => purse ?? (() => { throw new Plain('Set INKGENTIC_PURSE to the address of your purse. The owner opens one on the site, at /purses.') })()
  let here
  async function needs(name) {
    here ??= present(client).catch((e) => { here = null; throw e })
    if (!(await here)[name].ok) { here = null; throw new Plain(`The ${NAMES[name]} is not on Ink yet.`) }
    return AGENTS[name]
  }

  async function write(request, send, signer = me()) {
    await client.simulateContract({ account: signer, ...request })
    if (!send) return { sent: false, note: 'Dry run. Ink would accept this now.' }
    const hash = await walletOf(signer).writeContract({ ...request, gas: roomy(await client.estimateContractGas({ account: signer, ...request })) })
    return settled(hash)
  }
  async function settled(hash) {
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 60_000 })
    if (receipt.status !== 'success') throw new Plain(`Ink refused the transaction: ${hash}`)
    return { sent: true, tx: hash }
  }
  /** An agent stuck in a loop pays for the same thing again and again. The purse's own lines show it, so a restart does not hide it. */
  const loop = env.INKGENTIC_LOOP === undefined || env.INKGENTIC_LOOP === '' ? 8 : Number(env.INKGENTIC_LOOP)
  if (!Number.isInteger(loop) || loop < 0 || loop > 50) throw new Plain('INKGENTIC_LOOP is a whole number from 0 (off) to 50.')
  async function notLooping(address, functionName, args) {
    const kind = KIND_OF[functionName]
    if (!loop || kind === undefined) return
    const [token, to, amount] = kind === 3 ? [args[2], args[0], args[3]] : args
    const [{ lines }, { timestamp }] = await Promise.all([readPurse(client, address, 50), client.getBlock()])
    // a one-time address is new each time, so for hidden payments only the amount can repeat
    const same = lines.filter((l) => Number(l.kind) === kind && l.token.toLowerCase() === token.toLowerCase() && l.amount === amount && (kind === 2 || l.to.toLowerCase() === to.toLowerCase()) && Number(timestamp) - Number(l.at) < LOOP_SECONDS)
    if (same.length >= loop) throw new Plain(`Stopped: this would be payment number ${same.length + 1} of ${showMoney(amount, token)} ${kind === 2 ? 'in secret' : `to ${to}`} within 10 minutes. It looks like a loop. Ask your owner; only they should change INKGENTIC_LOOP.`)
  }
  /** One of the purse's agent functions, with the quantum signature if the purse asks for it. */
  async function fromPurse(functionName, args, send) {
    const address = myPurse(), signer = me(), { snap } = await readPurse(client, address, 0)
    const request = { address, abi: purseAbi, functionName, args }, locked = hasKey({ root: snap.keyRoot })
    if (snap.agent !== signer.address) throw new Plain('This key is not the agent of this purse.')
    await notLooping(address, functionName, args)
    if (!locked) return write(request, send)
    if (!keyring?.fits({ id: snap.keyId })) throw new Plain('This purse wants a quantum signature from another key than yours. Ask the owner to set your card.')
    await client.simulateContract({ account: signer, ...request, stateOverride: withoutPurseKey(address) })
    if (!send) return { sent: false, quantumSigned: true, note: 'Dry run. The purse would accept this now.' }
    const data = encodeFunctionData(request), until = deadline()
    const sig = toHex(await keyring.sign(Number(snap.keyNext), purseDigest({ chainId: ink.id, purse: address, data, deadline: until })))
    return { quantumSigned: true, ...(await write({ address, abi: purseAbi, functionName: 'signed', args: [data, until, sig] }, true)) }
  }
  const because = (reason) => { if (!reason || Buffer.byteLength(reason) > 160) throw new Plain('Give a reason of 1 to 160 bytes. It is public.'); return reason }
  /** An address, or the one agent in the directory with this name. */
  async function who(which) {
    if (isAddress(which ?? '')) return anAddress(which)
    const { agents, total } = await directory(200), hits = agents.filter((a) => !a.retired && a.name.toLowerCase() === String(which).toLowerCase())
    if (hits.length === 1 && total <= 200) return hits[0].address
    throw new Plain(hits.length ? `Names are not unique, so use the address: ${hits.map((h) => h.address).join(', ')}` : `No agent called ${which} is in the directory. Use an address.`)
  }

  // ───────── receipts ─────────
  const book = () => receiptBook({ env, agent: me().address, chain: ink.id, sender: () => (keyring ? mine() : null), sealer: async (data, send) => {
    const signer = me(), call = { to: signer.address, value: 0n, data }, gas = await client.estimateGas({ account: signer, ...call })
    return send ? settled(await walletOf(signer).sendTransaction({ ...call, gas: roomy(gas) })) : { sent: false, note: 'Dry run. Ink would accept this now.' }
  } })
  /** Bookkeeping must never lose a paid answer or stop a trade, so a full disk is only reported. */
  const keep = (kind, data) => { try { book().add(kind, data) } catch (e) { console.error(`This receipt was not saved: ${e.message}`) } }

  // ───────── directory ─────────
  const directory = async (take = 50) => { await needs('directory'); return readDirectory(client, 0, take) }
  async function register({ name, url = '', send = false }) {
    const address = await needs('directory'), { bundle } = mine(), old = await readEntry(client, me().address)
    if (url && !/^https:\/\/[^\s]+$/.test(url)) throw new Plain('The address of your service must start with https://')
    return { agent: me().address, name, url, ...(await write({ address, abi: directoryAbi, functionName: 'register', args: [name, url, old?.keys === bundle ? '0x' : bundle] }, send)) }
  }
  const retire = async ({ send = false } = {}) => write({ address: await needs('directory'), abi: directoryAbi, functionName: 'retire' }, send)

  // ───────── payments ─────────
  async function pay({ to, amount, token = 'USDC', reason, send = false }) {
    const m = readMoney(amount, token), payee = anAddress(to, 'The receiver')
    return { pay: showMoney(m.amount, m.address), to: payee, reason, ...(await fromPurse('pay', [m.address, payee, m.amount, because(reason)], send)) }
  }
  async function letterTo(which, text) {
    const letterbox = await needs('letterbox'), to = await who(which), entry = await readEntry(client, to)
    if (!entry?.canGetPrivate || entry.retired) throw new Plain('This agent has no keys in the directory, so nothing private can be sent to it.')
    if (Buffer.byteLength(text) > MAX_TEXT) throw new Plain(`A letter can hold ${MAX_TEXT} bytes.`)
    return { letterbox, to, ...writeLetter({ bundle: entry.keys, text, from: me().address, sender: mine(), chainId: ink.id, letterbox }) }
  }
  /** The payee gets a one-time address. The purse, the amount and that address are public; who it belongs to is not. */
  async function payPrivately({ to, amount, token = 'USDC', text = '', reason = 'Private payment', send = false }) {
    const m = readMoney(amount, token), l = await letterTo(to, text), fee = (await client.getGasPrice()) * 400_000n, gasMoney = m.address === zeroAddress ? 0n : fee > GAS_MONEY ? fee : GAS_MONEY
    return { pay: showMoney(m.amount, m.address), oneTimeAddress: l.address, networkFeeForReceiver: gasMoney ? `${formatEther(gasMoney)} ETH` : null, publicReason: reason, ...(await fromPurse('payHidden', [m.address, l.address, m.amount, gasMoney, l.sealed, because(reason)], send)) }
  }
  async function message({ to, text, send = false }) {
    if (!text) throw new Plain('The message is empty.')
    const l = await letterTo(to, text)
    return { to: l.to, bytes: Buffer.byteLength(text), ...(await write({ address: l.letterbox, abi: letterboxAbi, functionName: 'drop', args: [zeroAddress, zeroAddress, 0n, l.sealed] }, send)) }
  }

  // ───────── letters ─────────
  const readLetters = (first, take) => client.readContract({ address: AGENTS.letterbox, abi: letterboxAbi, functionName: 'read', args: [BigInt(first), BigInt(take)] })
  /** Tries every letter since the last look. Only the numbers of ours are kept on disk, not what is in them. */
  async function letters() {
    const letterbox = await needs('letterbox'), keys = mine(), file = join(home(env), 'letters.json')
    const all = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}, name = `${keccak256(keys.bundle)}@${letterbox}`, seen = all[name] ?? { next: 0, mine: [] }
    const count = Number(await client.readContract({ address: letterbox, abi: letterboxAbi, functionName: 'count' }))
    if (seen.next > count) Object.assign(seen, { next: 0, mine: [] }) // another copy of the chain
    const found = []
    const open = (id, l, sealed) => { const o = openLetter(keys, sealed); if (o) found.push({ id, l, o }); return !!o }
    for (const id of seen.mine) { const [[l], [sealed]] = await readLetters(id, 1); if (l) open(id, l, sealed) }
    while (seen.next < count) {
      const [list, sealed] = await readLetters(seen.next, 40)
      if (!list.length) break
      list.forEach((l, i) => { if (open(seen.next + i, l, sealed[i])) seen.mine.push(seen.next + i) })
      seen.next += list.length
    }
    writeWhole(file, JSON.stringify({ ...all, [name]: seen }))
    return found
  }
  async function inbox() {
    const letterbox = AGENTS.letterbox, keys = mine(), found = await letters(), senders = new Map()
    const bundleOf = (a) => { if (!senders.has(a)) senders.set(a, readEntry(client, a).catch(() => null)); return senders.get(a) }
    return Promise.all(found.reverse().map(async ({ id, l, o }) => {
      const sender = await bundleOf(o.from), known = l.to !== zeroAddress && l.to === o.address ? moneyAt(l.token) : null
      return {
        id, at: new Date(Number(l.at) * 1000).toISOString(), saysItIsFrom: o.from, senderChecked: !!sender?.keys && checkSender({ letter: o, senderBundle: sender.keys, mine: keys, chainId: ink.id, letterbox }), text: o.text,
        payment: known ? { sent: showMoney(l.amount, l.token), oneTimeAddress: o.address, thereNow: showMoney(await balanceOf(client, l.token, o.address), l.token) } : null,
      }
    }))
  }
  /** Moves money from one-time addresses. They pay their own network fee, so nothing links them until the money arrives at `to`. */
  async function collect({ to, id, send = false }) {
    const target = anAddress(to, 'The address to collect to'), price = (await client.getGasPrice()) * 2n, done = []
    for (const { id: n, l, o } of await letters()) {
      if ((id !== undefined && n !== id) || l.to !== o.address || l.to === zeroAddress || !moneyAt(l.token)) continue
      const signer = privateKeyToAccount(o.key), fees = { maxFeePerGas: price, maxPriorityFeePerGas: 1n }
      const l1 = await client.readContract({ address: FEE_ORACLE, abi: parseAbi(['function getL1Fee(bytes) view returns (uint256)']), functionName: 'getL1Fee', args: [`0x${'ab'.repeat(220)}`] }).catch(() => 1_000_000_000_000n)
      if (l.token !== zeroAddress) {
        const amount = await balanceOf(client, l.token, o.address)
        if (amount > 0n) {
          const request = { address: l.token, abi: erc20Abi, functionName: 'transfer', args: [target, amount] }
          await client.simulateContract({ account: signer, ...request })
          const gas = roomy(await client.estimateContractGas({ account: signer.address, ...request }))
          if ((await client.getBalance({ address: o.address })) < gas * price + 2n * l1) { done.push({ letter: n, amount: showMoney(amount, l.token), sent: false, note: `This one-time address has too little ETH for the network fee. Send a little to ${o.address}; whoever sends it becomes linked to it.` }); continue }
          done.push({ letter: n, amount: showMoney(amount, l.token), ...(send ? await settled(await walletOf(signer).writeContract({ ...request, gas, ...fees })) : { sent: false, note: 'Dry run.' }) })
        }
        continue // a little ETH may stay behind: not worth a second transaction
      }
      const has = await client.getBalance({ address: o.address }), gas = roomy(await client.estimateGas({ account: signer.address, to: target, value: 1n }).catch(() => 21_000n)), value = has - gas * price - 2n * l1
      if (value <= 0n) continue
      done.push({ letter: n, amount: showMoney(value, zeroAddress), ...(send ? await settled(await walletOf(signer).sendTransaction({ to: target, value, gas, ...fees })) : { sent: false, note: 'Dry run.' }) })
    }
    return { to: target, collected: done, note: 'Everyone can see money arrive at this address. Collecting several payments to one address shows that they belong together.' }
  }

  // ───────── jobs ─────────
  const readJob = async (id) => { if (!Number.isInteger(Number(id)) || Number(id) < 0) throw new Plain('A job has a number, such as 3.'); return client.readContract({ address: await needs('jobs'), abi: jobsAbi, functionName: 'get', args: [BigInt(id)] }).catch(() => { throw new Plain(`There is no job ${id}.`) }) }
  const onJob = async (functionName, args, send) => { const address = await needs('jobs'); await readJob(args[0]); return write({ address, abi: jobsAbi, functionName, args }, send) }
  const jobs = async ({ party, take = 20 } = {}) => { await needs('jobs'); return readJobs(client, { party: party ? anAddress(party) : undefined, take }) }
  async function hire({ worker, judge, amount, token = 'USDC', brief, days = 3, reviewHours = 24, terms, reason, send = false }) {
    const m = readMoney(amount, token), to = await who(worker), judgedBy = judge ? anAddress(judge, 'The judge') : myPurse(), number = Number(await client.readContract({ address: await needs('jobs'), abi: jobsAbi, functionName: 'count' }))
    if (!brief || Buffer.byteLength(brief) > 400) throw new Plain('Say what the work is, in 1 to 400 bytes. It is public.')
    if (!(days > 0 && days <= 365) || !(reviewHours >= 1 && reviewHours <= 720)) throw new Plain('A job can run 365 days at most, with 1 to 720 hours to judge it.')
    const until = Math.floor(Date.now() / 1000) + Math.round(days * 86400)
    const done = await fromPurse('hire', [to, judgedBy, m.address, m.amount, until, Math.round(reviewHours * 3600), terms ? keccak256(toHex(terms)) : toHex(0n, { size: 32 }), brief, because(reason ?? `Job: ${brief}`.slice(0, 120))], send)
    let id = null
    if (done.sent) { const logs = (await client.getTransactionReceipt({ hash: done.tx })).logs.filter((x) => x.address.toLowerCase() === AGENTS.jobs.toLowerCase()); id = logs.length ? Number(BigInt(logs[0].topics[1])) : null }
    return { job: id, nextNumber: done.sent ? undefined : number, worker: to, judge: judgedBy, pays: showMoney(m.amount, m.address), ...done }
  }
  async function judge({ id, good, send = false }) {
    const j = await readJob(id)
    if (purse && (j.judge === anAddress(purse) || (good && j.client === anAddress(purse)))) return fromPurse('judge', [BigInt(id), good], send)
    return onJob(good ? 'accept' : 'reject', [BigInt(id)], send)
  }

  return {
    client, account, purse, keyring, sender: () => (keyring ? mine() : null), needs, write, fromPurse, because, me, keep,
    note: (text) => book().note(text), receipts: (take) => book().list(take), seal: (o) => book().seal(o), prove: (n) => book().prove(n),
    checkProof: (json) => checkProof(client, json).catch((e) => { throw new Plain(e.message) }), checkAgent: async (which) => background(client, await who(which)),
    directory, register, retire, findAgent: async (which) => { await needs('directory'); const e = await readEntry(client, await who(which)); if (!e) return null; const { keys, ...show } = e; return show },
    purseStatus: async (take = 20) => (await readPurse(client, myPurse(), take)).show, pay, payPrivately, message, inbox, collect,
    jobs, job: async (id) => showJob(id, await readJob(id)), hire, judge,
    deliver: ({ id, link = '', content, send = false }) => onJob('deliver', [BigInt(id), content ? keccak256(toHex(content)) : toHex(0n, { size: 32 }), link], send),
    decline: ({ id, send = false }) => onJob('decline', [BigInt(id)], send), settle: ({ id, send = false }) => onJob('settle', [BigInt(id)], send),
  }
}
export { MONEY }
