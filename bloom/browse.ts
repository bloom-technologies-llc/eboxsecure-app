import { chromium, type BrowserContext, type Page } from '@playwright/test'
import { createClerkClient } from '@clerk/backend'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export interface SignedInAppOptions {
  origin: string
  startPath: string
  signInPath?: string
  userId?: string
  clerkSecretKey?: string
  headless: boolean
  viewport?: { width: number; height: number }
  videoDir?: string
  cdpPort?: number
}

export interface SignedInApp {
  context: BrowserContext
  page: Page
  url: string
}

async function until(check: () => Promise<boolean>, timeoutMs: number, message: string) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(message)
}

// Opens a Chromium with a CDP port so an agent can attach (Playwright MCP
// --cdp-endpoint, or chromium.connectOverCDP). When a user is given, signs
// them in with a Clerk sign-in token (the app's own <SignIn/> consumes
// __clerk_ticket), so no password or OTP is typed.
export async function openSignedInApp(options: SignedInAppOptions): Promise<SignedInApp> {
  const viewport = options.viewport ?? { width: 1440, height: 900 }
  const args = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
  if (options.cdpPort) args.push(`--remote-debugging-port=${options.cdpPort}`)
  const context = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-chromium-')), {
    headless: options.headless,
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
    args,
    viewport,
    permissions: ['camera', 'geolocation'],
    ...(options.videoDir ? { recordVideo: { dir: options.videoDir, size: viewport } } : {})
  })
  const page = context.pages()[0] ?? (await context.newPage())

  if (options.userId && options.clerkSecretKey && options.signInPath) {
    const clerk = createClerkClient({ secretKey: options.clerkSecretKey })
    const ticket = (await clerk.signInTokens.createSignInToken({ userId: options.userId, expiresInSeconds: 300 })).token
    await page.goto(`${options.origin}${options.signInPath}?__clerk_ticket=${ticket}`, { waitUntil: 'domcontentloaded' })
    // Clerk can ask a test user for a second factor on a new device
    // (/sign-in/factor-two). Test identities (+clerk_test, 555-01xx phones)
    // always accept the code 424242.
    let codeEntered = false
    await until(
      async () => {
        if ((await context.cookies(options.origin)).some((c) => c.name.startsWith('__session'))) return true
        if (!codeEntered && /factor-(one|two)/.test(page.url())) {
          const input = page.locator('input[autocomplete="one-time-code"], input[name="code"], input[inputmode="numeric"]').first()
          if (await input.isVisible().catch(() => false)) {
            await input.click()
            await page.keyboard.type('424242', { delay: 50 })
            codeEntered = true
          }
        }
        return false
      },
      60000,
      'Clerk did not sign the test user in'
    )
  }

  const url = `${options.origin}${options.startPath}`
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  return { context, page, url }
}
