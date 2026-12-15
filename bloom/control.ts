import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { openSignedInApp } from './browse'
import { pgUrl, readOnlyQuery } from './readonly'

const BLOOM = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(BLOOM, '..')
const STATE = process.env.BLOOM_STATE_DIR ?? path.join(BLOOM, '.state')
const EVIDENCE = path.join(BLOOM, 'evidence')
const cfg: any = JSON.parse(fs.readFileSync(path.join(BLOOM, 'config.json'), 'utf8'))
const APPS = Object.keys(cfg.apps) as string[]

class BloomError extends Error {
  exit: 1 | 2 | 3
  code: string
  hint?: string
  constructor(exit: 1 | 2 | 3, code: string, message: string, hint?: string) {
    super(message)
    this.exit = exit
    this.code = code
    this.hint = hint
  }
}
const productFail = (code: string, message: string, hint?: string) => new BloomError(1, code, message, hint)
const envFail = (code: string, message: string, hint?: string) => new BloomError(2, code, message, hint)
const usageFail = (message: string, hint?: string) => new BloomError(3, 'USAGE', message, hint)

const log = (...args: unknown[]) => console.error('[bloom]', ...args)
const emit = (value: unknown) => console.log(JSON.stringify(value, null, 2))
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function readJson(file: string): any {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
}

function git(...args: string[]): string {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' })
  return result.status === 0 ? result.stdout.trim() : ''
}

function gitState() {
  const sha = git('rev-parse', 'HEAD')
  const dirty = git('status', '--porcelain', '--', '.', ':(exclude)bloom', ':(exclude).claude') !== ''
  return { sha, dirty }
}

function worktreeId() {
  return process.env.BLOOM_WORKTREE_ID ?? fs.realpathSync(ROOT)
}
const slug = () => sha256(worktreeId()).slice(0, 6)

function minimalEnv(): Record<string, string> {
  const keep = ['PATH', 'HOME', 'USER', 'TMPDIR', 'LANG', 'TERM', 'SHELL', 'JAVA_HOME', 'ANDROID_HOME', 'DEVELOPER_DIR']
  const env: Record<string, string> = {}
  for (const key of keep) {
    const value = process.env[key]
    if (value !== undefined) env[key] = value
  }
  env.LANG = env.LANG || 'en_US.UTF-8'
  env.LC_ALL = 'en_US.UTF-8'
  return env
}

function parseEnvFile(file: string): Record<string, string> {
  const out: Record<string, string> = {}
  if (!fs.existsSync(file)) return out
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line)
    if (match) out[match[1]] = match[2].replace(/^["']|["']$/g, '')
  }
  return out
}

function loadSecrets(): Record<string, string> {
  const file = path.join(os.homedir(), '.bloom-secrets', `${cfg.client}.env`)
  const fromFile = parseEnvFile(file)
  const merged: Record<string, string> = {}
  const missing: string[] = []
  for (const name of cfg.secrets.required as string[]) {
    const value = process.env[name] || fromFile[name]
    if (!value) missing.push(name)
    else merged[name] = value
  }
  for (const name of Object.keys(fromFile)) if (!(name in merged)) merged[name] = process.env[name] || fromFile[name]
  if (missing.length > 0) {
    throw envFail('MISSING_SECRETS', `Missing: ${missing.join(', ')}`, `Set them in the environment or in ${file}`)
  }
  if (cfg.safety.requireClerkTestKey) {
    for (const name of ['CUSTOMER_CLERK_SECRET_KEY', 'ADMIN_CLERK_SECRET_KEY']) {
      if (!merged[name].startsWith('sk_test_')) throw envFail('CLERK_NOT_TEST', `${name} is not a test (sk_test_) key`, 'Verification only ever uses the Clerk development instances')
    }
    for (const name of ['CUSTOMER_CLERK_PUBLISHABLE_KEY', 'ADMIN_CLERK_PUBLISHABLE_KEY']) {
      if (!merged[name].startsWith('pk_test_')) throw envFail('CLERK_NOT_TEST', `${name} is not a test (pk_test_) key`)
    }
  }
  if (cfg.safety.requireStripeTestKey && !merged.STRIPE_SECRET_KEY.startsWith('sk_test_')) {
    throw envFail('STRIPE_NOT_TEST', 'STRIPE_SECRET_KEY is not a test (sk_test_) key', 'Verification only ever uses Stripe test mode')
  }
  return merged
}

function globMatch(value: string, pattern: string) {
  const re = new RegExp('^' + pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$')
  return re.test(value)
}

function assertNotProtected(url: string) {
  const host = new URL(url).hostname
  for (const pattern of cfg.safety.prodHosts as string[]) {
    if (globMatch(host, pattern)) {
      throw envFail('PROTECTED_HOST', `Database host ${host} matches a protected host (${pattern})`, 'Verification never touches the production or QA databases')
    }
  }
}

function cleanUrl(url: string) {
  const parsed = new URL(url)
  parsed.searchParams.delete('channel_binding')
  return parsed.toString()
}

function toPooled(url: string) {
  const parsed = new URL(url)
  const [first, ...rest] = parsed.hostname.split('.')
  if (!first.endsWith('-pooler')) parsed.hostname = [`${first}-pooler`, ...rest].join('.')
  return parsed.toString()
}

function readInstance(): any {
  return readJson(path.join(STATE, 'instance.json'))
}

function writeInstance(instance: any) {
  ensureDir(STATE)
  fs.writeFileSync(path.join(STATE, 'instance.json'), JSON.stringify(instance, null, 2), { mode: 0o600 })
}

function pidAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function stopPid(pid?: number) {
  if (!pid) return
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    try {
      process.kill(-pid, signal)
    } catch {
      try {
        process.kill(pid, signal)
      } catch {
        return
      }
    }
    if (signal === 'SIGTERM') {
      const deadline = Date.now() + 8000
      while (Date.now() < deadline && pidAlive(pid)) spawnSync('sleep', ['0.2'])
      if (!pidAlive(pid)) return
    }
  }
}

function stopProcesses(instance: any) {
  for (const proc of Object.values<any>(instance?.processes ?? {})) stopPid(proc?.pid)
}

async function portFree(port: number) {
  return await new Promise<boolean>((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(false))
    server.once('listening', () => server.close(() => resolve(true)))
    server.listen(port, '127.0.0.1')
  })
}

// Picks a base port with `count` consecutive free ports, starting from a
// position derived from the worktree so the same worktree tends to get the
// same ports (and Clerk/Stripe redirect URLs stay stable).
async function pickPorts(count: number) {
  const [low, high] = cfg.portRange as [number, number]
  const slots = Math.floor((high - low + 1) / 10)
  const start = parseInt(sha256(worktreeId()).slice(0, 8), 16) % slots
  for (let i = 0; i < slots; i++) {
    const base = low + ((start + i) % slots) * 10
    let ok = true
    for (let p = 0; p < count; p++) if (!(await portFree(base + p))) ok = false
    if (ok) return base
  }
  throw envFail('NO_PORT', 'No free port block in range')
}

const NEON = 'https://console.neon.tech/api/v2'

async function neon(secrets: Record<string, string>, method: string, apiPath: string, body?: unknown): Promise<any> {
  const response = await fetch(`${NEON}${apiPath}`, {
    method,
    headers: { Authorization: `Bearer ${secrets.NEON_API_KEY}`, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await response.text()
  if (!response.ok) throw envFail('NEON_API', `Neon ${method} ${apiPath} -> ${response.status}: ${text.slice(0, 300)}`)
  return text === '' ? {} : JSON.parse(text)
}

const projectPath = (secrets: Record<string, string>) => `/projects/${secrets.NEON_PROJECT_ID}`

async function listBranches(secrets: Record<string, string>): Promise<any[]> {
  return (await neon(secrets, 'GET', `${projectPath(secrets)}/branches?limit=1000`)).branches
}

function expiryIso() {
  return new Date(Date.now() + cfg.db.expiresHours * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

function assertDeletable(branch: any) {
  const protectedNames = new Set([cfg.db.parentBranch, ...(cfg.safety.protectedBranches as string[])])
  if (!branch.name.startsWith(cfg.db.branchPrefix) || protectedNames.has(branch.name) || branch.protected || branch.default) {
    throw envFail('REFUSE_DELETE', `Refusing to delete branch ${branch.name}`)
  }
}

async function deleteBranch(secrets: Record<string, string>, branch: any) {
  assertDeletable(branch)
  await neon(secrets, 'DELETE', `${projectPath(secrets)}/branches/${branch.id}`)
  const deadline = Date.now() + 60000
  while (Date.now() < deadline) {
    if (!(await listBranches(secrets)).find((b) => b.id === branch.id)) return
    await sleep(1500)
  }
  throw envFail('NEON_DELETE_TIMEOUT', `Branch ${branch.name} still present after 60s`)
}

async function branchUrls(secrets: Record<string, string>, branchId: string) {
  const query = `branch_id=${branchId}&database_name=${cfg.db.database}&role_name=${cfg.db.role}`
  const data = await neon(secrets, 'GET', `${projectPath(secrets)}/connection_uri?${query}`)
  const raw = cleanUrl(data.uri)
  const parsed = new URL(raw)
  parsed.hostname = parsed.hostname.replace('-pooler.', '.')
  const direct = parsed.toString()
  return { direct, pooled: toPooled(direct) }
}

async function waitForDb(url: string) {
  const deadline = Date.now() + 90000
  let last = ''
  while (Date.now() < deadline) {
    const client = new pg.Client({ connectionString: pgUrl(url), connectionTimeoutMillis: 8000 })
    try {
      await client.connect()
      await client.query('select 1')
      await client.end()
      return
    } catch (err: any) {
      last = String(err.message)
      try {
        await client.end()
      } catch {}
      await sleep(2000)
    }
  }
  throw envFail('DB_UNREACHABLE', `Database did not become reachable: ${last}`)
}

async function countTables(url: string) {
  const client = new pg.Client({ connectionString: pgUrl(url) })
  await client.connect()
  try {
    const result = await client.query("select count(*)::int as n from information_schema.tables where table_schema not in ('pg_catalog','information_schema')")
    return result.rows[0].n as number
  } finally {
    await client.end()
  }
}

function runLogged(command: string[], options: { cwd: string; env: Record<string, string>; logFile: string }) {
  ensureDir(path.dirname(options.logFile))
  const fd = fs.openSync(options.logFile, 'w')
  const result = spawnSync(command[0], command.slice(1), { cwd: options.cwd, env: options.env, stdio: ['ignore', fd, fd] })
  fs.closeSync(fd)
  const tail = fs.readFileSync(options.logFile, 'utf8').split('\n').slice(-30).join('\n')
  return { status: result.status ?? 1, tail }
}

function runLoggedAsync(command: string[], options: { cwd: string; env: Record<string, string>; logFile: string }) {
  ensureDir(path.dirname(options.logFile))
  const fd = fs.openSync(options.logFile, 'w')
  return new Promise<{ status: number; tail: string }>((resolve) => {
    const child = spawn(command[0], command.slice(1), { cwd: options.cwd, env: options.env, stdio: ['ignore', fd, fd] })
    child.on('exit', (code) => {
      fs.closeSync(fd)
      resolve({ status: code ?? 1, tail: fs.readFileSync(options.logFile, 'utf8').split('\n').slice(-30).join('\n') })
    })
  })
}

const PIDS = () => path.join(STATE, 'pids.json')

function startDetached(name: string, command: string[], options: { cwd: string; env: Record<string, string> }) {
  const logFile = path.join(STATE, `${name}.log`)
  const out = fs.openSync(logFile, 'w')
  const child = spawn(command[0], command.slice(1), { cwd: options.cwd, env: options.env, detached: true, stdio: ['ignore', out, out] })
  child.unref()
  const pids = readJson(PIDS()) ?? {}
  pids[name] = { pid: child.pid!, logFile }
  ensureDir(STATE)
  fs.writeFileSync(PIDS(), JSON.stringify(pids, null, 2))
  return { pid: child.pid!, logFile }
}

// Every process this worktree's bloom started, whether or not `up` finished.
function stopAllStarted() {
  stopProcesses({ processes: readJson(PIDS()) ?? {} })
  fs.rmSync(PIDS(), { force: true })
}

function tail(file: string, lines = 30) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').slice(-lines).join('\n') : ''
}

// The environment every app gets: every key from the .env.example files
// blanked (so nothing from a developer's shell or QA leaks in), fixed fakes for
// services that are switched off, then the per-app real test keys.
function appEnv(app: string, secrets: Record<string, string>, ctx: { urls: { direct: string; pooled: string }; ports: Record<string, number>; kvPort: number; kvToken: string; stripeWebhookSecret: string }) {
  const env = minimalEnv()
  for (const file of cfg.env.blankEverythingIn as string[]) for (const key of Object.keys(parseEnvFile(path.join(ROOT, file)))) env[key] = ''
  Object.assign(env, cfg.env.fixed)
  delete env.SKIP_ENV_VALIDATION
  for (const [envName, secretName] of Object.entries<string>(cfg.env.perApp[app]?.fromSecrets ?? {})) env[envName] = secrets[secretName] ?? ''
  for (const passthrough of ['GOOGLE_GEOCODING_API_KEY', 'PACKAGEX_API_KEY', 'IMAGE_CDN_HOST']) if (secrets[passthrough]) env[passthrough] = secrets[passthrough]
  env.PICKUP_TOKEN_JWT_SECRET_KEY = Buffer.from(sha256(`bloom-pickup-${slug()}`).slice(0, 32)).toString('base64')
  env.DATABASE_URL = ctx.urls.pooled
  env.UPSTASH_REDIS_REST_URL = `http://127.0.0.1:${ctx.kvPort}`
  env.UPSTASH_REDIS_REST_TOKEN = ctx.kvToken
  env.KV_REST_API_URL = env.UPSTASH_REDIS_REST_URL
  env.KV_REST_API_TOKEN = ctx.kvToken
  env.STRIPE_WEBHOOK_SECRET = ctx.stripeWebhookSecret
  env.BASE_URL = `http://localhost:${ctx.ports.web}`
  env.ADMIN_PORTAL_BASE_URL = `http://localhost:${ctx.ports.admin}`
  env.VERCEL_URL = ''
  env.PORT = String(ctx.ports[app])
  return env
}

function parseFlags(args: string[]) {
  const flags: Record<string, any> = { ids: [] }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--fresh') flags.fresh = true
    else if (arg === '--no-build') flags.noBuild = true
    else if (arg === '--as') flags.as = args[++i]
    else if (arg === '--app') flags.app = args[++i]
    else if (arg === '--platform') flags.platform = args[++i]
    else if (arg === '--target') flags.target = args[++i]
    else if (arg === '--email') flags.email = args[++i]
    else if (arg === '--path') flags.path = args[++i]
    else if (arg === '--headed') flags.headed = true
    else if (arg === '--mobile-viewport') flags.mobileViewport = true
    else if (arg === '--stop') flags.stop = true
    else if (arg === '--remote') flags.remote = args[++i]
    else if (arg === '--device') flags.device = args[++i]
    else if (arg.startsWith('--')) throw usageFail(`Unknown flag ${arg}`)
    else flags.ids.push(arg)
  }
  return flags
}

function evidenceDir() {
  return ensureDir(path.join(EVIDENCE, git('rev-parse', 'HEAD')))
}

function ensureInstalled() {
  if (fs.existsSync(path.join(ROOT, 'node_modules', '.prisma', 'client'))) return
  log('installing repo dependencies (first run in this worktree)')
  const [command, ...rest] = cfg.install as string[]
  if (spawnSync(command, rest, { cwd: ROOT, stdio: ['ignore', 2, 2] }).status !== 0) throw envFail('INSTALL_FAILED', `${cfg.install.join(' ')} failed`)
  for (const step of cfg.postInstall as string[][]) {
    const result = spawnSync(step[0], step.slice(1), { cwd: ROOT, stdio: ['ignore', 2, 2], env: { ...process.env, DATABASE_URL: 'postgresql://bloom@localhost/bloom' } })
    if (result.status !== 0) throw envFail('INSTALL_FAILED', `${step.join(' ')} failed`)
  }
}

function stripeWebhookSecret(secrets: Record<string, string>) {
  const result = spawnSync('stripe', ['listen', '--print-secret', '--api-key', secrets.STRIPE_SECRET_KEY], { encoding: 'utf8' })
  const secret = (result.stdout ?? '').trim()
  if (result.status !== 0 || !secret.startsWith('whsec_')) {
    throw envFail('STRIPE_CLI', 'Could not get a webhook secret from the Stripe CLI', 'Install it: brew install stripe/stripe-cli/stripe')
  }
  return secret
}

async function waitHttp(url: string, ok: (status: number) => boolean, timeoutMs: number, alive: () => boolean) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!alive()) return false
    try {
      const response = await fetch(url, { redirect: 'manual' })
      if (ok(response.status)) return true
    } catch {}
    await sleep(1000)
  }
  return false
}

async function cmdUp(flags: Record<string, any>) {
  const secrets = loadSecrets()
  ensureInstalled()
  const id = slug()
  const wantName = `${cfg.db.branchPrefix}${id}`
  const existing = readInstance()
  log('stopping anything a previous run left behind')
  stopProcesses(existing)
  stopAllStarted()
  try {
    await upInner(flags, secrets, id, wantName, existing)
  } catch (err) {
    log('up failed; stopping what it started')
    stopAllStarted()
    throw err
  }
}

async function upInner(flags: Record<string, any>, secrets: Record<string, string>, id: string, wantName: string, existing: any) {
  const branches = await listBranches(secrets)
  const parent = branches.find((b) => b.name === cfg.db.parentBranch)
  if (!parent) throw envFail('NO_PARENT', `Neon branch ${cfg.db.parentBranch} not found`)
  let branch = branches.find((b) => b.name === wantName)
  const reuse = branch && existing && !flags.fresh
  if (branch && !reuse) {
    log(`deleting ${branch.name}`)
    await deleteBranch(secrets, branch)
    branch = undefined
  }
  let created = false
  if (!branch) {
    log(`creating ${wantName} from ${cfg.db.parentBranch}`)
    branch = (await neon(secrets, 'POST', `${projectPath(secrets)}/branches`, { endpoints: [{ type: 'read_write' }], branch: { name: wantName, parent_id: parent.id, expires_at: expiryIso() } })).branch
    created = true
  } else {
    await neon(secrets, 'PATCH', `${projectPath(secrets)}/branches/${branch.id}`, { branch: { expires_at: expiryIso() } })
  }
  const urls = await branchUrls(secrets, branch.id)
  assertNotProtected(urls.direct)
  assertNotProtected(urls.pooled)
  await waitForDb(urls.direct)
  if (created) {
    const tables = await countTables(urls.direct)
    if (tables !== 0) {
      await deleteBranch(secrets, branch)
      throw envFail('PARENT_NOT_EMPTY', `New branch has ${tables} tables. ${cfg.db.parentBranch} must stay empty`, 'Wipe it again; never put data in it')
    }
  }

  const base = existing?.ports && reuse ? existing.ports.web : await pickPorts(4)
  const ports: Record<string, number> = { web: base, admin: base + 1, marketing: base + 2 }
  const kvPort = base + 3
  const kvToken = existing?.kvToken && reuse ? existing.kvToken : randomBytes(16).toString('hex')
  ensureDir(STATE)
  if (created) {
    for (const file of ['kv.json', 'relayed.json']) fs.rmSync(path.join(STATE, file), { force: true })
  }

  const processes: Record<string, { pid: number; logFile: string }> = {}
  const baseEnv = { ...minimalEnv(), DATABASE_URL: urls.direct }
  if (created) {
    log('migrating')
    const migrate = runLogged(cfg.db.migrate, { cwd: ROOT, env: baseEnv, logFile: path.join(STATE, 'migrate.log') })
    if (migrate.status !== 0) throw productFail('MIGRATION_FAILED', 'Migrations did not apply from an empty database', migrate.tail)
  }

  const relayConfig = {
    directUrl: urls.direct,
    startedAt: Date.now(),
    targets: [
      {
        instance: 'customer',
        secretKey: secrets.CUSTOMER_CLERK_SECRET_KEY,
        userWebhook: { url: `http://127.0.0.1:${ports.web}${cfg.apps.web.clerkWebhookPath}`, secret: secrets.CUSTOMER_CLERK_CREATE_USER_WEBHOOK_SECRET },
        sessionWebhook: { url: `http://127.0.0.1:${ports.web}/api/webhook/clerk-manage-session`, secret: secrets.CUSTOMER_CLERK_MANAGE_SESSION_WEBHOOK_SECRET }
      },
      {
        instance: 'admin',
        secretKey: secrets.ADMIN_CLERK_SECRET_KEY,
        userWebhook: { url: `http://127.0.0.1:${ports.admin}${cfg.apps.admin.clerkWebhookPath}`, secret: secrets.ADMIN_CLERK_CREATE_USER_WEBHOOK_SECRET }
      }
    ]
  }
  log('starting the local KV and the Clerk webhook relay')
  processes.sidecar = startDetached('sidecar', [path.join(BLOOM, 'node_modules/.bin/tsx'), path.join(BLOOM, 'sidecar.ts')], {
    cwd: BLOOM,
    env: { ...minimalEnv(), BLOOM_STATE_DIR: STATE, BLOOM_KV_PORT: String(kvPort), BLOOM_RELAY_CONFIG: JSON.stringify(relayConfig) }
  })
  if (!(await waitHttp(`http://127.0.0.1:${kvPort}/ping`, (s) => s === 200, 20000, () => pidAlive(processes.sidecar.pid)))) {
    throw envFail('SIDECAR_FAILED', 'The local KV did not start', tail(processes.sidecar.logFile))
  }

  if (created) {
    log('seeding')
    const seed = runLogged([path.join(BLOOM, 'node_modules/.bin/tsx'), ...(cfg.db.seed as string[])], {
      cwd: BLOOM,
      env: { ...minimalEnv(), ...secrets, BLOOM_STATE_DIR: STATE, BLOOM_SLUG: id, DATABASE_URL_DIRECT: urls.direct, UPSTASH_REDIS_REST_URL: `http://127.0.0.1:${kvPort}`, UPSTASH_REDIS_REST_TOKEN: kvToken },
      logFile: path.join(STATE, 'seed.log')
    })
    if (seed.status !== 0) throw envFail('SEED_FAILED', 'Seed failed', seed.tail)
  }

  const whsec = stripeWebhookSecret(secrets)
  const ctx = { urls, ports, kvPort, kvToken, stripeWebhookSecret: whsec }

  if (!flags.noBuild) {
    log(`building ${APPS.join(', ')} (a few minutes)`)
    const builds = await Promise.all(
      APPS.map((app) => runLoggedAsync(['npx', 'next', 'build'], { cwd: path.join(ROOT, cfg.apps[app].cwd), env: { ...appEnv(app, secrets, ctx), NODE_ENV: 'production' }, logFile: path.join(STATE, `${app}-build.log`) }))
    )
    builds.forEach((build, i) => {
      if (build.status !== 0) throw productFail('BUILD_FAILED', `${APPS[i]} did not build`, build.tail)
    })
  }

  for (const app of APPS) {
    log(`starting ${app} on :${ports[app]}`)
    processes[app] = startDetached(app, ['npx', 'next', 'start', '-p', String(ports[app])], { cwd: path.join(ROOT, cfg.apps[app].cwd), env: appEnv(app, secrets, ctx) })
  }
  log('forwarding Stripe test webhooks to the local site')
  processes.stripe = startDetached('stripe', ['stripe', 'listen', '--api-key', secrets.STRIPE_SECRET_KEY, '--all-snapshot', '--forward-to', `http://127.0.0.1:${ports.web}${cfg.apps.web.stripeWebhookPath}`], { cwd: ROOT, env: minimalEnv() })

  for (const app of APPS) {
    const ready = await waitHttp(`http://127.0.0.1:${ports[app]}${cfg.apps[app].readyPath}`, (s) => s < 500, cfg.readyTimeoutMs, () => pidAlive(processes[app].pid))
    if (!ready) {
      stopProcesses({ processes })
      throw productFail('APP_NOT_READY', `${app} did not become ready`, tail(processes[app].logFile))
    }
  }

  const { sha, dirty } = gitState()
  const instance = {
    slug: id,
    worktree: worktreeId(),
    ports,
    kvPort,
    kvToken,
    urls: Object.fromEntries(APPS.map((app) => [app, `http://localhost:${ports[app]}`])),
    processes,
    branchId: branch.id,
    branchName: branch.name,
    freshBranch: created,
    direct: urls.direct,
    pooled: urls.pooled,
    sha,
    dirty,
    startedAt: new Date().toISOString()
  }
  writeInstance(instance)
  const actors = readJson(path.join(STATE, 'actors.json')) ?? {}
  emit({
    ok: true,
    command: 'up',
    slug: id,
    webUrl: instance.urls.web,
    adminUrl: instance.urls.admin,
    marketingUrl: instance.urls.marketing,
    apiUrl: `${instance.urls.web}/api/trpc`,
    branch: branch.name,
    freshBranch: created,
    actors: Object.fromEntries(Object.entries<any>(actors).map(([name, a]) => [name, { app: a.instance === 'admin' ? 'admin' : 'web', kind: a.kind, plan: a.plan, onboarded: a.onboarded, email: a.email }])),
    password: cfg.actorPassword,
    clerkTestCode: '424242',
    stripeTestCard: '4242 4242 4242 4242',
    expiresInHours: cfg.db.expiresHours,
    sha,
    dirty
  })
}

async function requireLiveInstance() {
  const instance = readInstance()
  if (!instance) throw envFail('NO_INSTANCE', 'No instance running for this worktree', './bloom/control up')
  for (const app of APPS) {
    if (!pidAlive(instance.processes?.[app]?.pid)) throw envFail('APP_DEAD', `${app} is not running`, './bloom/control up')
  }
  return instance
}

function actorsFor(instanceName?: string) {
  const actors = readJson(path.join(STATE, 'actors.json')) ?? {}
  return instanceName ? Object.fromEntries(Object.entries<any>(actors).filter(([, a]) => a.instance === instanceName)) : actors
}

async function cmdDb(flags: Record<string, any>) {
  const sql = flags.ids.join(' ')
  if (!sql) throw usageFail('Give a SELECT statement')
  const instance = readInstance()
  if (!instance) throw envFail('NO_INSTANCE', 'No instance running for this worktree', './bloom/control up')
  let result
  try {
    result = await readOnlyQuery(instance.direct, sql)
  } catch (err: any) {
    throw usageFail(String(err.message))
  }
  const dir = ensureDir(path.join(evidenceDir(), 'readback'))
  const file = path.join(dir, `db-${Date.now()}.json`)
  fs.writeFileSync(file, JSON.stringify({ sql, ...result }, null, 2))
  emit({ ok: true, command: 'db', readback: path.relative(ROOT, file), ...result })
}

async function clerkUserByEmail(secretKey: string, email: string) {
  const response = await fetch(`https://api.clerk.com/v1/users?email_address=${encodeURIComponent(email)}`, { headers: { Authorization: `Bearer ${secretKey}` } })
  const users = (await response.json()) as any[]
  return users[0]
}

// Evidence videos are .mp4 with idle time cut (bloom/video.sh); see CONTRACT.md "Videos" in bloom-stack.
function toMp4(input: string, output: string): { ok: boolean; note: string } {
  const done = spawnSync(path.join(BLOOM, 'video.sh'), [input, output], { encoding: 'utf8', timeout: 600000 })
  const lines = (done.stderr ?? '').trim().split('\n').filter(Boolean)
  if (done.status === 0) return { ok: true, note: lines.at(-1) ?? '' }
  return { ok: false, note: lines.at(-1) ?? done.error?.message ?? `video.sh exited ${done.status}` }
}

// The browser process converts its recording after SIGTERM and leaves the outcome here.
const VIDEO_RESULT = path.join(STATE, 'browse-video.json')

// What `down` says about a recording it stopped; a failed conversion is a warning, the teardown still happens.
const videoNote = (video: any) => (video ? (video.ok ? { video: video.video } : { videoError: `VIDEO_FAILED: ${video.note}. Raw recording kept at ${video.raw}; convert it with ./bloom/video.sh <raw> <evidence>/video/<name>.mp4` }) : {})

function stopBrowse() {
  const file = path.join(STATE, 'browse.json')
  const running = readJson(file)
  fs.rmSync(VIDEO_RESULT, { force: true })
  if (running?.pid && pidAlive(running.pid)) {
    process.kill(running.pid, 'SIGTERM')
    const deadline = Date.now() + 180000
    while (Date.now() < deadline && pidAlive(running.pid)) spawnSync('sleep', ['0.2'])
  }
  fs.rmSync(file, { force: true })
  return readJson(VIDEO_RESULT)
}

async function cmdBrowse(flags: Record<string, any>) {
  if (flags.stop) {
    const video = stopBrowse()
    if (video && !video.ok) throw envFail('VIDEO_FAILED', `The recording was not converted to .mp4: ${video.note}`, `Raw recording kept at ${video.raw}; convert it with ./bloom/video.sh <raw> <evidence>/video/<name>.mp4 (needs ffmpeg with libx264)`)
    emit({ ok: true, command: 'browse', stopped: true, ...(video ? { video: video.video, note: video.note } : {}) })
    return
  }
  const appName: string = flags.app ?? 'web'
  const appCfg = cfg.apps[appName]
  if (!appCfg) throw usageFail(`Unknown app ${appName}`, `Known: ${APPS.join(', ')}`)
  const secrets = loadSecrets()
  const target: string = flags.target ?? 'local'
  let origin: string
  let userId: string | undefined
  let actorLabel: string | null = null
  const clerkSecret = appCfg.clerk === 'admin' ? secrets.ADMIN_CLERK_SECRET_KEY : appCfg.clerk === 'customer' ? secrets.CUSTOMER_CLERK_SECRET_KEY : undefined
  if (target === 'qa') {
    origin = cfg.qa[appName]
    if (!origin) throw usageFail(`No QA URL for ${appName}`)
    if (flags.email && clerkSecret) {
      const user = await clerkUserByEmail(clerkSecret, flags.email)
      if (!user) throw usageFail(`No Clerk user ${flags.email} in the ${appCfg.clerk} instance`)
      userId = user.id
      actorLabel = flags.email
    }
  } else {
    const instance = await requireLiveInstance()
    origin = instance.urls[appName]
    if (appCfg.clerk) {
      const name: string = flags.as ?? (appCfg.clerk === 'admin' ? 'corporate' : 'customerA')
      const actors = actorsFor(appCfg.clerk)
      if (!actors[name]) throw usageFail(`Unknown test user ${name} for ${appName}`, `Known: ${Object.keys(actors).join(', ')}`)
      userId = actors[name].userId
      actorLabel = name
    }
  }
  const stateFile = path.join(STATE, 'browse.json')
  const running = readJson(stateFile)
  if (running && pidAlive(running.pid)) throw envFail('BROWSE_RUNNING', `A browser is already running (${running.app} as ${running.actor})`, `Use ${running.cdpUrl}, or stop it with ./bloom/control browse --stop`)
  const cdpPort = await (async () => {
    for (let p = 9300 + (parseInt(slug(), 16) % 400); p < 9800; p++) if (await portFree(p)) return p
    throw envFail('NO_PORT', 'No free CDP port')
  })()
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-video-'))
  let session
  try {
    session = await openSignedInApp({
      origin,
      startPath: flags.path ?? appCfg.startPath,
      ...(userId ? { signInPath: appCfg.signInPath, userId, clerkSecretKey: clerkSecret } : {}),
      headless: !flags.headed,
      viewport: flags.mobileViewport ? { width: 390, height: 844 } : undefined,
      cdpPort,
      videoDir: scratch
    })
  } catch (err) {
    fs.rmSync(scratch, { recursive: true, force: true })
    throw err instanceof BloomError ? err : envFail('BROWSE_FAILED', String((err as Error).message))
  }
  const dir = evidenceDir()
  const screens = ensureDir(path.join(dir, 'screens'))
  const info = { pid: process.pid, app: appName, target, actor: actorLabel, cdpUrl: `http://127.0.0.1:${cdpPort}`, url: session.url, evidence: path.relative(ROOT, screens), video: path.relative(ROOT, path.join(dir, 'video')) }
  fs.writeFileSync(stateFile, JSON.stringify(info, null, 2))
  emit({ ok: true, command: 'browse', ...info, note: `${actorLabel ? `Signed in as ${actorLabel} and recording` : 'Recording'} ${appName} (${target}). Attach to cdpUrl, save screenshots under evidence, and stop with ./bloom/control browse --stop, which saves the video under video.` })
  await new Promise<void>((resolve) => {
    process.once('SIGINT', () => resolve())
    process.once('SIGTERM', () => resolve())
  })
  const recording = session.page.video()
  if (!session.page.isClosed()) await session.page.close()
  let keepScratch = false
  if (recording) {
    const raw = path.join(scratch, 'raw.webm')
    const out = path.join(ensureDir(path.join(dir, 'video')), `${appName}${actorLabel && target === 'local' ? `-${actorLabel}` : ''}-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}.mp4`)
    await recording.saveAs(raw)
    await session.context.close()
    const converted = toMp4(raw, out)
    // Never ship the raw .webm: on failure keep it out of video/ and say where it is.
    keepScratch = !converted.ok
    if (!converted.ok) console.error(`VIDEO_FAILED: ${converted.note}. Raw recording kept at ${raw}`)
    fs.writeFileSync(VIDEO_RESULT, JSON.stringify({ ok: converted.ok, note: converted.note, video: path.relative(ROOT, out), raw }))
  } else {
    await session.context.close()
  }
  if (!keepScratch) fs.rmSync(scratch, { recursive: true, force: true })
  fs.rmSync(stateFile, { force: true })
}

async function clerkSessionToken(secretKey: string, userId: string) {
  const headers = { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json' }
  const session = await (await fetch('https://api.clerk.com/v1/sessions', { method: 'POST', headers, body: JSON.stringify({ user_id: userId }) })).json()
  if (!session.id) throw envFail('CLERK_SESSION', `Could not create a Clerk session: ${JSON.stringify(session).slice(0, 300)}`)
  const token = await (await fetch(`https://api.clerk.com/v1/sessions/${session.id}/tokens`, { method: 'POST', headers, body: '{}' })).json()
  return { sessionId: session.id as string, jwt: token.jwt as string }
}

async function cmdToken(flags: Record<string, any>) {
  const instance = await requireLiveInstance()
  const secrets = loadSecrets()
  const actors = actorsFor()
  const name: string = flags.as ?? 'customerA'
  const actor = actors[name]
  if (!actor) throw usageFail(`Unknown test user ${name}`, `Known: ${Object.keys(actors).join(', ')}`)
  const admin = actor.instance === 'admin'
  const { sessionId, jwt } = await clerkSessionToken(admin ? secrets.ADMIN_CLERK_SECRET_KEY : secrets.CUSTOMER_CLERK_SECRET_KEY, actor.userId)
  emit({ ok: true, command: 'token', actor: name, apiUrl: `${instance.urls[admin ? 'admin' : 'web']}/api/trpc`, sessionId, bearer: jwt, note: 'Short-lived (about a minute). Send it as "Authorization: Bearer <bearer>" and ask again when it expires. The relay records the session in the Session table within a few seconds.' })
}

function mobileCfg(flags: Record<string, any>) {
  const name: string = flags.app ?? 'customer'
  const surface = cfg.mobile[name]
  if (!surface) throw usageFail(`Unknown mobile app ${name}`, `Known: customer, scanner`)
  const platform: string = flags.platform ?? 'ios'
  if (!['ios', 'android'].includes(platform)) throw usageFail('--platform ios|android')
  return { name, surface, platform }
}

function mobileEnv(instance: any, secrets: Record<string, string>, surface: any, platform: string) {
  const host = platform === 'android' ? '10.0.2.2' : '127.0.0.1'
  return {
    ...minimalEnv(),
    CI: '1',
    EXPO_NO_TELEMETRY: '1',
    EXPO_PUBLIC_API_URL: `http://${host}:${instance.ports[surface.api]}`,
    EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: surface.clerk === 'admin' ? secrets.ADMIN_CLERK_PUBLISHABLE_KEY : secrets.CUSTOMER_CLERK_PUBLISHABLE_KEY
  }
}

// One-time per device: a development build (expo-dev-client) of the app,
// installed on the booted simulator or emulator. Afterwards `mobile` only
// needs Metro. `expo run` generates ios/ and android/ folders (git-ignored).
async function cmdMobileBuild(flags: Record<string, any>) {
  const instance = await requireLiveInstance()
  const secrets = loadSecrets()
  const { name, surface, platform } = mobileCfg(flags)
  const args = platform === 'ios' ? ['expo', 'run:ios', '--no-bundler', ...(flags.device ? ['--device', flags.device] : [])] : ['expo', 'run:android', '--no-bundler', ...(flags.device ? ['--device', flags.device] : [])]
  log(`building the ${name} development app for ${platform} (10 to 20 minutes the first time)`)
  const pkgFile = path.join(ROOT, surface.cwd, 'package.json')
  const pkgBefore = fs.readFileSync(pkgFile, 'utf8')
  const result = await runLoggedAsync(['npx', ...args], { cwd: path.join(ROOT, surface.cwd), env: mobileEnv(instance, secrets, surface, platform), logFile: path.join(STATE, `mobile-build-${name}-${platform}.log`) })
  // expo prebuild rewrites the app's ios/android scripts; keep the tree clean.
  fs.writeFileSync(pkgFile, pkgBefore)
  const buildLog = fs.readFileSync(path.join(STATE, `mobile-build-${name}-${platform}.log`), 'utf8')
  // Expo installs the app, then asks System Events to bring Simulator.app
  // forward; from a background shell that AppleEvent can time out. The app is
  // installed by then, so that is not a build failure.
  const installedThenTimedOut = /Installing on /.test(buildLog) && /AppleEvent timed out/.test(buildLog)
  if (result.status !== 0 && !installedThenTimedOut) throw productFail('MOBILE_BUILD_FAILED', `${name} did not build for ${platform}`, result.tail)
  emit({ ok: true, command: 'mobile-build', app: name, platform, bundleId: surface.bundleId })
}

async function cmdMobile(flags: Record<string, any>) {
  const instance = await requireLiveInstance()
  const secrets = loadSecrets()
  const { name, surface, platform } = mobileCfg(flags)
  const file = path.join(STATE, 'metro.json')
  const port = cfg.mobile.metroPort
  const base = `http://127.0.0.1:${port}`
  const existing = readJson(file)
  const key = `${name}:${platform}:${instance.ports.web}`
  let running = false
  if (existing && pidAlive(existing.pid) && existing.key === key) {
    try {
      running = (await (await fetch(`${base}/status`)).text()).includes('packager-status:running')
    } catch {}
  }
  if (!running) {
    if (existing) {
      stopPid(existing.pid)
      fs.rmSync(file, { force: true })
    }
    if (!(await portFree(port))) throw envFail('METRO_PORT_BUSY', `Port ${port} is in use`, 'Mobile verification runs one at a time; stop the other Metro server')
    log(`starting Metro for ${name} against the local API`)
    const proc = startDetached('metro', ['npx', 'expo', 'start', '--dev-client', '--port', String(port), '--clear'], { cwd: path.join(ROOT, surface.cwd), env: mobileEnv(instance, secrets, surface, platform) })
    if (!(await waitHttp(`${base}/status`, (s) => s === 200, 120000, () => pidAlive(proc.pid)))) throw envFail('METRO_FAILED', 'Metro did not start', tail(proc.logFile, 15))
    fs.writeFileSync(file, JSON.stringify({ pid: proc.pid, key }))
    log('warming the JS bundle (first load is slow)')
    try {
      await fetch(`${base}/node_modules/expo-router/entry.bundle?platform=${platform}&dev=true&hot=false`, { signal: AbortSignal.timeout(300000) })
    } catch {}
  }
  const dir = evidenceDir()
  const actors = actorsFor(surface.clerk)
  emit({
    ok: true,
    command: 'mobile',
    app: name,
    platform,
    bundleId: surface.bundleId,
    metroPort: port,
    apiUrl: mobileEnv(instance, secrets, surface, platform).EXPO_PUBLIC_API_URL,
    signIn: Object.fromEntries(Object.entries<any>(actors).map(([n, a]) => [n, a.email])),
    password: cfg.actorPassword,
    clerkTestCode: '424242',
    evidence: path.relative(ROOT, ensureDir(path.join(dir, 'screens'))),
    video: path.relative(ROOT, ensureDir(path.join(dir, 'video'))),
    note: `Drive the ${platform} device with the device tools (device_open, then the agent-device command it returns): record start <video>/<name>.mp4, open ${surface.bundleId} --relaunch --metro-port ${port}, sign in with an email above and the password, screenshot into evidence, record stop. Needs ./bloom/control mobile-build once per device.`
  })
}

const EVIDENCE_BRANCH = 'bloom-evidence'
const MEDIA = /\.(png|mp4|json|md)$/

function githubWebBase(): string {
  const url = git('remote', 'get-url', 'origin')
  const found = url.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/)
  if (!found) throw envFail('NO_GITHUB_REMOTE', 'origin is not a GitHub remote')
  return `https://github.com/${found[1]}`
}

// Cut idle time in an .mp4 (bloom/video.sh, in place; safe to run again), then shrink it if it is still big.
function prepareVideo(file: string) {
  const prepared = toMp4(file, file)
  if (!prepared.ok) throw envFail('VIDEO_FAILED', `bloom/video.sh failed on ${path.basename(file)}: ${prepared.note}`, 'Needs ffmpeg with libx264. Fix it and run publish again; videos are never published as they were recorded')
  if (fs.statSync(file).size < 3_000_000) return
  const out = `${file}.small.mp4`
  const done = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf', 'scale=540:-2', '-crf', '30', '-movflags', '+faststart', '-an', out], { stdio: 'ignore' })
  if (done.status === 0 && fs.statSync(out).size < fs.statSync(file).size) fs.renameSync(out, file)
  else fs.rmSync(out, { force: true })
}

function walkEvidence(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walkEvidence(full) : [full]
  })
}

async function cmdPublish(flags: Record<string, any>) {
  const state = gitState()
  // `publish <sha>` publishes the evidence of an earlier commit on this branch.
  const sha: string = flags.ids[0] ? git('rev-parse', flags.ids[0]) : state.sha
  if (!sha) throw usageFail(`Unknown commit ${flags.ids[0]}`)
  if (state.dirty) throw envFail('DIRTY_TREE', 'The git tree is dirty; evidence belongs to one commit', 'Commit first, then run /bloom-verify and publish')
  const source = path.join(EVIDENCE, sha)
  const checked = spawnSync(path.join(BLOOM, 'check-evidence.sh'), [source], { encoding: 'utf8' })
  if (checked.status !== 0) throw envFail('EVIDENCE_INCOMPLETE', `The evidence for ${sha.slice(0, 8)} is incomplete: ${checked.stderr.trim()}`, 'Run /bloom-verify first')
  const web = githubWebBase()
  const remote: string = flags.remote ?? git('remote', 'get-url', 'origin')
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-publish-'))
  const run = (...args: string[]) => {
    const result = spawnSync('git', args, { cwd: work, encoding: 'utf8' })
    if (result.status !== 0) throw envFail('PUBLISH_FAILED', `git ${args[0]} failed: ${result.stderr.trim().split('\n').slice(-2).join(' ')}`)
    return result.stdout.trim()
  }
  const cloned = spawnSync('git', ['clone', '--quiet', '--depth', '1', '--branch', EVIDENCE_BRANCH, '--single-branch', remote, work], { encoding: 'utf8' })
  if (cloned.status !== 0) {
    fs.rmSync(work, { recursive: true, force: true })
    fs.mkdirSync(work, { recursive: true })
    run('init', '--quiet')
    run('checkout', '--quiet', '--orphan', EVIDENCE_BRANCH)
    run('remote', 'add', 'origin', remote)
  }
  const target = path.join(work, sha)
  fs.rmSync(target, { recursive: true, force: true })
  const webm = walkEvidence(source).filter((file) => /\.webm$/.test(file))
  if (webm.length) throw envFail('WEBM_EVIDENCE', `video/ must hold only .mp4 files, found ${webm.map((f) => path.relative(source, f)).join(', ')}`, 'Convert each with ./bloom/video.sh <file>.webm <file>.mp4, delete the .webm and fix the links in report.md')
  for (const file of walkEvidence(source)) {
    if (!MEDIA.test(file) || file.endsWith('pr-comment.md')) continue
    const destination = path.join(target, path.relative(source, file))
    ensureDir(path.dirname(destination))
    fs.copyFileSync(file, destination)
    if (destination.endsWith('.mp4')) prepareVideo(destination)
  }
  run('add', '--all')
  const pending = run('status', '--porcelain')
  if (pending) {
    run('commit', '--quiet', '-m', `evidence for ${sha}`)
    run('push', '--quiet', 'origin', EVIDENCE_BRANCH)
  }
  const raw = (rel: string) => `${web}/blob/${EVIDENCE_BRANCH}/${sha}/${rel}?raw=true`
  const files = walkEvidence(target).map((file) => path.relative(target, file))
  const shots = files.filter((f) => f.startsWith('screens/') && f.endsWith('.png'))
  const videos = files.filter((f) => f.startsWith('video/') && f.endsWith('.mp4'))
  const report = fs.readFileSync(path.join(target, 'report.md'), 'utf8').replace(/\]\(((?!https?:|mailto:|\/)[^)#]+)\)/g, (_, rel) => `](${raw(rel)})`)
  const body = [
    `## Bloom evidence for [\`${sha.slice(0, 8)}\`](${web}/commit/${sha})`,
    '',
    report.trim(),
    '',
    ...(videos.length ? ['### Videos', '', ...videos.flatMap((v) => [`<video src="${raw(v)}" controls muted width="640"></video>`, '', `[${path.basename(v)}](${raw(v)})`, ''])] : []),
    ...(shots.length ? ['### Screenshots', '', ...shots.map((f) => `<img src="${raw(f)}" alt="${path.basename(f)}" width="260">`), ''] : []),
    `<sub>Evidence is stored on the \`${EVIDENCE_BRANCH}\` branch under \`${sha}/\`.</sub>`
  ].join('\n')
  const commentFile = path.join(source, 'pr-comment.md')
  fs.writeFileSync(commentFile, body + '\n')
  fs.rmSync(work, { recursive: true, force: true })
  emit({ ok: true, command: 'publish', sha, branch: EVIDENCE_BRANCH, pushed: Boolean(pending), screenshots: shots.length, videos: videos.length, comment: path.relative(ROOT, commentFile), note: `Post it with: gh pr comment <number> --body-file ${path.relative(ROOT, commentFile)}` })
}

async function cmdStatus() {
  const instance = readInstance()
  if (!instance) {
    emit({ ok: true, command: 'status', running: false })
    return
  }
  const processes = Object.fromEntries(Object.entries<any>(instance.processes ?? {}).map(([name, p]) => [name, { alive: pidAlive(p.pid), log: path.relative(ROOT, p.logFile) }]))
  emit({ ok: true, command: 'status', running: true, urls: instance.urls, branch: instance.branchName, processes, browse: readJson(path.join(STATE, 'browse.json')) })
}

async function cmdDown() {
  const instance = readInstance()
  const video = stopBrowse()
  const metro = readJson(path.join(STATE, 'metro.json'))
  if (metro) {
    stopPid(metro.pid)
    fs.rmSync(path.join(STATE, 'metro.json'), { force: true })
  }
  if (!instance) {
    emit({ ok: true, command: 'down', note: 'nothing running', ...videoNote(video) })
    return
  }
  stopProcesses(instance)
  stopAllStarted()
  let deleted = false
  const secrets = loadSecrets()
  const branch = (await listBranches(secrets)).find((b) => b.id === instance.branchId)
  if (branch) {
    await deleteBranch(secrets, branch)
    deleted = true
  }
  fs.rmSync(path.join(STATE, 'instance.json'), { force: true })
  emit({ ok: true, command: 'down', branchDeleted: deleted, evidenceKept: true, ...videoNote(video) })
}

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  const flags = parseFlags(rest)
  switch (command) {
    case 'up':
      return await cmdUp(flags)
    case 'status':
      return await cmdStatus()
    case 'db':
      return await cmdDb(flags)
    case 'browse':
      return await cmdBrowse(flags)
    case 'mobile':
      return await cmdMobile(flags)
    case 'mobile-build':
      return await cmdMobileBuild(flags)
    case 'token':
      return await cmdToken(flags)
    case 'publish':
      return await cmdPublish(flags)
    case 'down':
      return await cmdDown()
    default:
      throw usageFail(
        'Commands: up [--fresh] [--no-build] | status | browse [--app web|admin|marketing] [--as <actor>] [--target local|qa --email <email>] [--path /x] [--mobile-viewport] [--headed] | browse --stop | mobile [--app customer|scanner] [--platform ios|android] | mobile-build [--app ...] [--platform ...] [--device <id>] | token [--as <actor>] | db "<select>" | publish | down'
      )
  }
}

main().catch((err: any) => {
  if (err instanceof BloomError) {
    emit({ ok: false, error: { code: err.code, message: err.message, hint: err.hint } })
    process.exit(err.exit)
  }
  emit({ ok: false, error: { code: 'UNEXPECTED', message: String(err?.stack ?? err?.message ?? err) } })
  process.exit(2)
})
