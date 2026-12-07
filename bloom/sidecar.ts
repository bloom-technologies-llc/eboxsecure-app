// Long-running helper started by `./bloom/control up`. Two jobs:
//
// 1. A local stand-in for Upstash Redis (the REST protocol @upstash/redis
//    speaks), so verification never reads or writes the shared QA Redis.
//    Data is kept in memory and saved to .state/kv.json.
// 2. A Clerk webhook relay. Clerk's development instances are shared with the
//    deployed QA site and cannot reach localhost, so this polls Clerk for new
//    users and session changes and delivers them to the local apps as signed
//    (svix) webhooks, exercising the apps' real webhook handlers.
import { createHmac, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import pg from 'pg'
import { pgUrl } from './readonly'

const STATE = process.env.BLOOM_STATE_DIR!
const KV_PORT = Number(process.env.BLOOM_KV_PORT)
const config = JSON.parse(process.env.BLOOM_RELAY_CONFIG ?? '{}') as {
  directUrl: string
  startedAt: number
  targets: { instance: 'customer' | 'admin'; secretKey: string; userWebhook?: { url: string; secret: string }; sessionWebhook?: { url: string; secret: string } }[]
}

const log = (...args: unknown[]) => console.log(new Date().toISOString(), ...args)

// ---------- KV ----------
const kvFile = path.join(STATE, 'kv.json')
const store = new Map<string, string>(Object.entries(fs.existsSync(kvFile) ? JSON.parse(fs.readFileSync(kvFile, 'utf8')) : {}))
let saveTimer: NodeJS.Timeout | null = null
function save() {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    fs.writeFileSync(kvFile, JSON.stringify(Object.fromEntries(store), null, 2))
  }, 100)
}

function run(command: unknown[]): unknown {
  const [rawName, ...args] = command.map((part) => String(part))
  const name = rawName.toUpperCase()
  switch (name) {
    case 'PING':
      return 'PONG'
    case 'GET':
      return store.get(args[0]) ?? null
    case 'MGET':
      return args.map((key) => store.get(key) ?? null)
    case 'SET': {
      const nx = args.some((a) => a.toUpperCase() === 'NX')
      if (nx && store.has(args[0])) return null
      store.set(args[0], args[1])
      save()
      return 'OK'
    }
    case 'DEL': {
      let n = 0
      for (const key of args) if (store.delete(key)) n++
      save()
      return n
    }
    case 'EXISTS':
      return args.filter((key) => store.has(key)).length
    case 'KEYS': {
      const re = new RegExp('^' + args[0].split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$')
      return [...store.keys()].filter((key) => re.test(key))
    }
    case 'EXPIRE':
    case 'PEXPIRE':
      return store.has(args[0]) ? 1 : 0
    case 'TTL':
      return store.has(args[0]) ? -1 : -2
    case 'FLUSHALL':
    case 'FLUSHDB':
      store.clear()
      save()
      return 'OK'
    default:
      throw new Error(`ERR bloom kv does not implement ${name}`)
  }
}

function encode(value: unknown, base64: boolean): unknown {
  if (!base64) return value
  if (typeof value === 'string') return Buffer.from(value, 'utf8').toString('base64')
  if (Array.isArray(value)) return value.map((v) => encode(v, base64))
  return value
}

const kvServer = http.createServer((req, res) => {
  let body = ''
  req.on('data', (chunk) => (body += chunk))
  req.on('end', () => {
    const base64 = String(req.headers['upstash-encoding'] ?? '').toLowerCase() === 'base64'
    const url = new URL(req.url ?? '/', 'http://localhost')
    const reply = (status: number, payload: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(payload))
    }
    try {
      let parsed: unknown = body ? JSON.parse(body) : null
      if (!parsed && url.pathname !== '/') parsed = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
      if (url.pathname === '/pipeline' || url.pathname === '/multi-exec') {
        const results = (parsed as unknown[][]).map((command) => {
          try {
            return { result: encode(run(command), base64) }
          } catch (err) {
            return { error: String((err as Error).message) }
          }
        })
        reply(200, results)
        return
      }
      reply(200, { result: encode(run(parsed as unknown[]), base64) })
    } catch (err) {
      reply(400, { error: String((err as Error).message) })
    }
  })
})
kvServer.listen(KV_PORT, '127.0.0.1', () => log(`kv listening on ${KV_PORT}`))

// ---------- Clerk relay ----------
const relayedFile = path.join(STATE, 'relayed.json')
const relayed: Record<string, string> = fs.existsSync(relayedFile) ? JSON.parse(fs.readFileSync(relayedFile, 'utf8')) : {}
const saveRelayed = () => fs.writeFileSync(relayedFile, JSON.stringify(relayed, null, 2))

function svixHeaders(secret: string, body: string) {
  const id = `msg_bloom_${randomUUID()}`
  const timestamp = Math.floor(Date.now() / 1000).toString()
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64')
  const signature = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64')
  return { 'content-type': 'application/json', 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': `v1,${signature}` }
}

async function deliver(target: { url: string; secret: string }, type: string, data: unknown) {
  const body = JSON.stringify({ type, object: 'event', data })
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const response = await fetch(target.url, { method: 'POST', headers: svixHeaders(target.secret, body), body })
      log(`relay ${type} -> ${target.url}: ${response.status}`)
      if (response.status < 500) return response.status
    } catch (err) {
      log(`relay ${type} failed: ${(err as Error).message}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)))
  }
  return 0
}

async function clerk(secretKey: string, apiPath: string): Promise<any> {
  const response = await fetch(`https://api.clerk.com/v1${apiPath}`, { headers: { Authorization: `Bearer ${secretKey}` } })
  if (!response.ok) throw new Error(`clerk ${apiPath} -> ${response.status}`)
  return await response.json()
}

async function localUserIds(): Promise<string[]> {
  const client = new pg.Client({ connectionString: pgUrl(config.directUrl) })
  await client.connect()
  try {
    const result = await client.query(`select id from "User" where "userType" = 'CUSTOMER'`)
    return result.rows.map((row) => String(row.id))
  } finally {
    await client.end()
  }
}

async function tick() {
  for (const target of config.targets) {
    if (target.userWebhook) {
      const users: any[] = await clerk(target.secretKey, '/users?order_by=-created_at&limit=25')
      for (const user of users) {
        const key = `user:${user.id}`
        if (relayed[key] || user.created_at < config.startedAt || user.public_metadata?.bloom === true) continue
        await deliver(target.userWebhook, 'user.created', user)
        relayed[key] = 'created'
        saveRelayed()
      }
    }
    if (target.sessionWebhook) {
      for (const userId of await localUserIds()) {
        const sessions: any[] = await clerk(target.secretKey, `/sessions?user_id=${userId}&limit=20`)
        for (const session of sessions) {
          const key = `session:${session.id}`
          if (relayed[key] === session.status) continue
          const type = session.status === 'active' ? 'session.created' : session.status === 'revoked' ? 'session.revoked' : session.status === 'removed' ? 'session.removed' : 'session.ended'
          const status = await deliver(target.sessionWebhook, type, session)
          if (status >= 200 && status < 300) {
            relayed[key] = session.status
            saveRelayed()
          }
        }
      }
    }
  }
}

async function loop() {
  for (;;) {
    try {
      await tick()
    } catch (err) {
      log(`relay tick failed: ${(err as Error).message}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 3000))
  }
}
if (config.targets?.length) loop()

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    fs.writeFileSync(kvFile, JSON.stringify(Object.fromEntries(store), null, 2))
    process.exit(0)
  })
}
