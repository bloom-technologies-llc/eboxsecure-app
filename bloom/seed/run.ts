// Seeds a fresh verification database. Creates (or reuses) the bloom test users
// in both Clerk development instances, gives the paying customers a real
// Stripe test-mode subscription, writes the subscription into the local KV the
// way the Stripe webhook would, and inserts locations, carriers and orders in
// every state a person can see. Writes .state/actors.json.
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { pgUrl } from '../readonly'

const here = path.dirname(fileURLToPath(import.meta.url))
const cfg = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.json'), 'utf8'))
const stateDir = process.env.BLOOM_STATE_DIR ?? path.join(here, '..', '.state')
const env = process.env as Record<string, string>

for (const key of ['CUSTOMER_CLERK_SECRET_KEY', 'ADMIN_CLERK_SECRET_KEY']) {
  if (!env[key]?.startsWith('sk_test_')) {
    console.error(`seed: refusing to run, ${key} is not a Clerk test key`)
    process.exit(2)
  }
}
if (!env.STRIPE_SECRET_KEY?.startsWith('sk_test_')) {
  console.error('seed: refusing to run, STRIPE_SECRET_KEY is not a test key')
  process.exit(2)
}

const clerkKey = (instance: string) => (instance === 'admin' ? env.ADMIN_CLERK_SECRET_KEY : env.CUSTOMER_CLERK_SECRET_KEY)

async function clerk(instance: string, method: string, apiPath: string, body?: unknown): Promise<any> {
  const response = await fetch(`https://api.clerk.com/v1${apiPath}`, {
    method,
    headers: { Authorization: `Bearer ${clerkKey(instance)}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`clerk ${method} ${apiPath} -> ${response.status}: ${text.slice(0, 400)}`)
  return text ? JSON.parse(text) : {}
}

async function stripe(method: string, apiPath: string, form?: Record<string, string>): Promise<any> {
  const response = await fetch(`https://api.stripe.com/v1${apiPath}`, {
    method,
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form ? new URLSearchParams(form).toString() : undefined
  })
  const json = await response.json()
  if (!response.ok) throw new Error(`stripe ${method} ${apiPath} -> ${response.status}: ${JSON.stringify(json).slice(0, 400)}`)
  return json
}

async function kvSet(key: string, value: unknown) {
  const response = await fetch(env.UPSTASH_REDIS_REST_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.UPSTASH_REDIS_REST_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(['SET', key, JSON.stringify(value)])
  })
  if (!response.ok) throw new Error(`kv set ${key} -> ${response.status}`)
}

type Actor = {
  instance: 'customer' | 'admin'
  firstName: string
  lastName: string
  kind: 'customer' | 'corporate' | 'manager' | 'associate'
  plan?: string
  onboarded?: boolean
  location?: number
  phone?: string
}

async function ensureClerkUser(name: string, actor: Actor) {
  const externalId = `bloom-${name}`
  const email = `bloom-${name.toLowerCase()}+clerk_test@example.com`
  const found: any[] = await clerk(actor.instance, 'GET', `/users?external_id=${externalId}`)
  let user = found[0]
  if (user && user.public_metadata?.bloom !== true) throw new Error(`${externalId} exists but was not created by bloom; refusing to touch it`)
  if (!user) {
    const base = {
      external_id: externalId,
      email_address: [email],
      first_name: actor.firstName,
      last_name: actor.lastName,
      password: cfg.actorPassword,
      skip_password_checks: true,
      public_metadata: { bloom: true }
    }
    try {
      user = await clerk(actor.instance, 'POST', '/users', actor.phone ? { ...base, phone_number: [actor.phone] } : base)
    } catch (err) {
      if (!actor.phone) throw err
      user = await clerk(actor.instance, 'POST', '/users', base)
    }
    console.error(`seed: created ${actor.instance} user ${externalId}`)
  } else {
    await clerk(actor.instance, 'PATCH', `/users/${user.id}`, { password: cfg.actorPassword, skip_password_checks: true, sign_out_of_other_sessions: false })
    // Actors are shared by every worktree; undo state a previous run may have
    // left that changes how sign-in behaves (two-step verification).
    if (user.two_factor_enabled) {
      await clerk(actor.instance, 'DELETE', `/users/${user.id}/mfa`)
      console.error(`seed: turned two-step verification back off for ${externalId}`)
    }
  }
  return { userId: user.id as string, email }
}

async function priceIds(plan: string) {
  const keys = [plan, `${plan}_allowance`, `${plan}_overdue_holding`]
  const query = keys.map((k) => `lookup_keys[]=${encodeURIComponent(k)}`).join('&')
  const prices = (await stripe('GET', `/prices?${query}&limit=10`)).data as any[]
  return keys.map((key) => {
    const price = prices.find((p) => p.lookup_key === key)
    if (!price) throw new Error(`Stripe test price with lookup key ${key} not found`)
    return price
  })
}

async function ensureSubscription(userId: string, email: string, plan: string) {
  // One Stripe test customer per actor per worktree, so concurrent worktrees
  // never change each other's subscriptions or cards.
  const slug = env.BLOOM_SLUG ?? 'shared'
  const search = await stripe('GET', `/customers/search?query=${encodeURIComponent(`metadata['userId']:'${userId}' AND metadata['bloomSlug']:'${slug}'`)}`)
  let customer = search.data[0]
  if (!customer) {
    customer = await stripe('POST', '/customers', { email, 'metadata[userId]': userId, 'metadata[bloom]': 'true', 'metadata[bloomSlug]': slug })
    const pm = await stripe('POST', '/payment_methods/pm_card_visa/attach', { customer: customer.id })
    await stripe('POST', `/customers/${customer.id}`, { 'invoice_settings[default_payment_method]': pm.id })
  }
  const prices = await priceIds(plan)
  const wanted = prices.map((p) => p.id).sort().join(',')
  let subscription = (await stripe('GET', `/subscriptions?customer=${customer.id}&status=active&limit=1`)).data[0]
  const has = subscription ? subscription.items.data.map((i: any) => i.price.id).sort().join(',') : ''
  if (subscription && has !== wanted) {
    await stripe('DELETE', `/subscriptions/${subscription.id}`)
    subscription = undefined
  }
  if (!subscription) {
    const form: Record<string, string> = { customer: customer.id, 'metadata[bloom]': 'true' }
    prices.forEach((price, i) => {
      form[`items[${i}][price]`] = price.id
      if (price.recurring?.usage_type !== 'metered') form[`items[${i}][quantity]`] = '1'
    })
    subscription = await stripe('POST', '/subscriptions', form)
  }
  await kvSet(`stripe:customer:${customer.id}`, {
    subscriptionId: subscription.id,
    status: subscription.status,
    priceIds: subscription.items.data.map((item: any) => item.price.id),
    currentPeriodEnd: subscription.items.data[0]?.current_period_end,
    currentPeriodStart: subscription.items.data[0]?.current_period_start,
    cancelAtPeriodEnd: subscription.cancel_at_period_end
  })
  return customer.id as string
}

const db = new pg.Client({ connectionString: pgUrl(env.DATABASE_URL_DIRECT) })
await db.connect()
const q = (sql: string, params: unknown[] = []) => db.query(sql, params)

await q('BEGIN')
const locations = [
  { name: 'Bloom Test Hub Downtown', address1: '100 Monument Cir', city: 'Indianapolis', state: 'IN', zip: '46204', type: 'FRANCHISE' },
  { name: 'Bloom Test Agent Northside', address1: '5500 N Keystone Ave', city: 'Indianapolis', state: 'IN', zip: '46220', type: 'AGENT' }
]
const locationIds: number[] = []
for (const loc of locations) {
  const address = `${loc.address1}, ${loc.city}, ${loc.state} ${loc.zip}`
  const row = await q(
    `insert into "Location" (name, address, address1, city, state, zip, "countryCode", email, "locationType", "updatedAt") values ($1,$2,$3,$4,$5,$6,'US',$7,$8,now()) returning id`,
    [loc.name, address, loc.address1, loc.city, loc.state, loc.zip, `bloom-location-${locationIds.length + 1}@example.com`, loc.type]
  )
  const id = row.rows[0].id as number
  locationIds.push(id)
  for (let day = 0; day < 7; day++) {
    const open = day !== 0
    await q(`insert into "LocationHours" (id, "locationId", "dayOfWeek", "openTime", "closeTime", "isOpen") values ($1,$2,$3,$4,$5,$6)`, [
      randomUUID(),
      id,
      day,
      open ? '09:00' : null,
      open ? '18:00' : null,
      open
    ])
  }
}
const carrierIds: number[] = []
for (const name of ['USPS', 'UPS', 'FedEx', 'DHL']) {
  const row = await q(`insert into "Carrier" (name, "updatedAt") values ($1, now()) returning id`, [name])
  carrierIds.push(row.rows[0].id)
}
await q('COMMIT')

const actors: Record<string, any> = {}
for (const [name, spec] of Object.entries<Actor>(cfg.actors)) {
  const { userId, email } = await ensureClerkUser(name, spec)
  const locationId = spec.location ? locationIds[spec.location - 1] : null
  await q('BEGIN')
  if (spec.kind === 'customer') {
    await q(`insert into "User" (id, "userType", "updatedAt") values ($1, 'CUSTOMER', now())`, [userId])
    let stripeCustomerId: string | null = null
    if (spec.plan) stripeCustomerId = await ensureSubscription(userId, email, spec.plan)
    const tier = (spec.plan ?? 'basic').replace(/_yearly$/, '').toUpperCase()
    await q(
      `insert into "CustomerAccount" (id, "firstName", "lastName", email, "phoneNumber", "photoLink", "stripeCustomerId", subscription, "virtualAddress", "shippingAddress") values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        userId,
        spec.firstName,
        spec.lastName,
        email,
        spec.phone ?? null,
        spec.onboarded ? cfg.samplePortraitUrl : null,
        stripeCustomerId,
        tier,
        spec.onboarded ? `EBX-${name.toUpperCase()}` : null,
        spec.onboarded ? '742 Evergreen Terrace, Indianapolis, IN 46204' : null
      ]
    )
    await q(`insert into "NotificationPreference" (id, "userId", "notificationEmail", "phoneNumber", "updatedAt") values ($1,$2,$3,$4,now())`, [randomUUID(), userId, email, spec.phone ?? null])
    if (locationId) await q(`insert into "UserFavoriteLocation" (id, "userId", "locationId", "isPrimary", "updatedAt") values ($1,$2,$3,true,now())`, [randomUUID(), userId, locationId])
  } else if (spec.kind === 'corporate') {
    await q(`insert into "User" (id, "userType", "updatedAt") values ($1, 'CORPORATE', now())`, [userId])
    await q(`insert into "CorporateAccount" (id) values ($1)`, [userId])
  } else {
    await q(`insert into "User" (id, "userType", "updatedAt") values ($1, 'EMPLOYEE', now())`, [userId])
    await q(`insert into "EmployeeAccount" (id, "employeeRole", "locationId") values ($1,$2,$3)`, [userId, spec.kind === 'manager' ? 'MANAGER' : 'ASSOCIATE', locationId])
  }
  await q('COMMIT')
  actors[name] = { userId, email, password: cfg.actorPassword, instance: spec.instance, kind: spec.kind, plan: spec.plan ?? null, onboarded: Boolean(spec.onboarded), locationId }
  console.error(`seed: ${name} ready (${spec.kind}${spec.plan ? `, ${spec.plan}` : ''})`)
}

const day = 24 * 3600 * 1000
const orders: { customer: string; location: number; state: 'waiting' | 'ready' | 'picked' | 'overdue'; carrier: number; total: number }[] = [
  { customer: 'customerA', location: 1, state: 'ready', carrier: 0, total: 42.5 },
  { customer: 'customerA', location: 1, state: 'ready', carrier: 1, total: 18.99 },
  { customer: 'customerA', location: 1, state: 'overdue', carrier: 2, total: 120 },
  { customer: 'customerA', location: 1, state: 'picked', carrier: 0, total: 65.25 },
  { customer: 'customerA', location: 1, state: 'waiting', carrier: 3, total: 9.99 },
  { customer: 'customerB', location: 2, state: 'ready', carrier: 1, total: 33 },
  { customer: 'customerB', location: 2, state: 'picked', carrier: 2, total: 12.5 }
]
await q('BEGIN')
let n = 0
for (const order of orders) {
  const owner = actors[order.customer]
  if (!owner) continue
  n++
  const now = Date.now()
  const delivered = order.state === 'waiting' ? null : new Date(order.state === 'overdue' ? now - 9 * day : now - (n % 3) * day)
  const processed = order.state === 'waiting' ? null : delivered
  const pickedUp = order.state === 'picked' ? new Date(now - 0.5 * day) : null
  await q(
    `insert into "Order" ("customerId", "vendorOrderId", "updatedAt", total, "shippedLocationId", "deliveredDate", "processedAt", "pickedUpAt", "pickedUpById", "carrierId", "trackingNumber", "sourceChannel") values ($1,$2,now(),$3,$4,$5,$6,$7,$8,$9,$10,'SCAN')`,
    [owner.userId, `BLOOM-${1000 + n}`, order.total, locationIds[order.location - 1], delivered, processed, pickedUp, pickedUp ? owner.userId : null, carrierIds[order.carrier], `1Z999BLOOM${String(n).padStart(4, '0')}`]
  )
}
await q('COMMIT')
await db.end()

fs.mkdirSync(stateDir, { recursive: true })
fs.writeFileSync(path.join(stateDir, 'actors.json'), JSON.stringify(actors, null, 2))
fs.writeFileSync(path.join(stateDir, 'fixtures.json'), JSON.stringify({ locationIds, carrierIds, orders: n }, null, 2))
console.error(`seed: ${Object.keys(actors).length} actors, ${locationIds.length} locations, ${n} orders`)
