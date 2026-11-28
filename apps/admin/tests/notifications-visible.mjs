import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'

const base = process.env.ADMIN_E2E_URL ?? 'http://localhost:4174'
let browser
let page
const errors = []

before(async () => {
  browser = await chromium.launch({ headless: true })
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' })
  await page.getByLabel('Admin email').fill(process.env.ADMIN_EMAIL)
  await page.getByLabel('Password').fill(process.env.ADMIN_PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL(`${base}/`)
})

after(async () => {
  await browser?.close()
})

test('the notification panel is visibly rendered after clicking the bell', async () => {
  await page.waitForSelector('[data-testid="notification-count"]', { timeout: 10000 }).catch(() => {})
  await page.getByLabel('Notifications').click()
  const panel = page.locator('.notification-panel')
  await panel.waitFor({ state: 'visible', timeout: 5000 })
  const box = await panel.boundingBox()
  assert.ok(box && box.width > 200 && box.height > 50, 'panel must have a real visible box')
  assert.equal(await panel.locator('.notification-item').count() > 0, true)
  assert.deepEqual(errors, [])
})

test('Escape and outside click close the panel', async () => {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(100)
  assert.equal(await page.locator('.notification-panel').count(), 0)
  await page.getByLabel('Notifications').click()
  await page.waitForTimeout(100)
  await page.mouse.click(400, 700)
  await page.waitForTimeout(100)
  assert.equal(await page.locator('.notification-panel').count(), 0)
})

test('clicking a notification marks it read and navigates', async () => {
  await page.getByLabel('Notifications').click()
  const item = page.locator('.notification-item').first()
  const title = await item.locator('strong').textContent()
  const before = await page.locator('[data-testid="notification-count"]').textContent().catch(() => '0')
  await item.click()
  await page.waitForTimeout(400)
  assert.notEqual(page.url().replace(base, ''), '/')
  assert.ok(title && title.length > 0)
  const after = await page.locator('[data-testid="notification-count"]').textContent().catch(() => '0')
  assert.equal(Number(after), Math.max(0, Number(before) - 1))
})

test('the panel fits a 390px viewport and mark-all clears the badge', async () => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByLabel('Notifications').click()
  const box = await page.locator('.notification-panel').boundingBox()
  assert.ok(box && box.x >= 0 && box.x + box.width <= 390, 'panel must stay inside the viewport')
  await page.getByText('Mark all as read').click()
  await page.waitForTimeout(300)
  assert.equal(await page.locator('[data-testid="notification-count"]').count(), 0)
})
