const assert = require('node:assert/strict')
const { chromium } = require('playwright')

async function checkWaterfall(page) {
  // Reverse capture order so a timeline position cannot double as an entry index.
  const count = 120
  const url = (position) => `https://example.test/request/${position}`
  const entries = Array.from({ length: count }, (_, index) => {
    const position = count - index - 1
    return {
      startedDateTime: new Date(Date.UTC(2026, 0, 1) + position * 20).toISOString(),
      time: 10,
      request: { method: 'GET', url: url(position) },
      response: { status: 200 },
      timings: { send: 0, wait: 10, receive: 0 },
    }
  })
  const log = { version: '1.2', creator: { name: 'smoke', version: '1' }, entries }
  await page.getByRole('button', { name: 'Get Started' }).click()
  await page.locator('main input[type=file]').setInputFiles({
    name: 'waterfall.har', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ log })),
  })

  const waterfall = page.getByRole('tab', { name: 'Waterfall' })
  const list = page.getByRole('listbox', { name: 'Waterfall requests' })
  const row = (position) => list.getByRole('option', { name: `GET ${url(position)}, 200, 10 ms`, exact: true })
  const detail = (position) => page.locator('#tabpanel-requests')
    .getByText(url(position), { exact: true }).filter({ visible: true }).waitFor()
  const press = (key) => page.keyboard.press(key)

  async function checkFocus(position) {
    const option = row(position)
    await option.waitFor()
    assert.equal(await option.getAttribute('aria-posinset'), String(position + 1))
    assert.equal(await option.getAttribute('aria-setsize'), String(count))
    assert.equal(await option.getAttribute('aria-selected'), 'true')
    assert.equal(await list.locator('[tabindex="0"]').count(), 1)
    assert.ok(await option.evaluate((el) => {
      const style = getComputedStyle(el)
      const label = getComputedStyle(el.firstElementChild)
      const rect = el.getBoundingClientRect()
      const list = el.closest('[role=listbox]')
      const top = list.getBoundingClientRect().top
      return el.matches(':focus-visible') && el.tabIndex === 0 && style.outlineStyle === 'solid'
        && parseFloat(style.outlineWidth) >= 2 && style.outlineColor !== style.backgroundColor
        && label.outline === style.outline && label.outlineOffset === style.outlineOffset
        && rect.top >= top - 1 && rect.bottom <= top + list.clientHeight + 1
    }), `Expected visible keyboard focus on request ${position}`)
  }

  for (const theme of ['light', 'dark']) {
    await page.locator('button[title^="Theme:"]').click()
    await page.locator(`html.${theme}`).waitFor()
    await waterfall.click()
    await page.getByRole('button', { name: 'Fit', exact: true }).focus()
    await press('Tab')
    await checkFocus(0)
    assert.equal(await row(60).count(), 0, 'Target must start outside the mounted range')
    await press('ArrowUp')
    await checkFocus(0)
    for (let i = 0; i < 60; i++) await press('ArrowDown')
    await checkFocus(60)
    await press('End')
    await checkFocus(count - 1)
    await press('ArrowDown')
    await checkFocus(count - 1)
    if (theme === 'light') {
      await press('Home')
      await checkFocus(0)
      await press('ArrowDown')
      await checkFocus(1)
      await press('Enter')
      await detail(1)
    } else {
      await press('ArrowUp')
      await checkFocus(count - 2)
      await press('Space')
      await detail(count - 2)
    }
    console.log(`✓ Waterfall keyboard focus and sorted selection (${theme})`)
  }

  await waterfall.click()
  await row(3).click()
  await detail(3)
  console.log('✓ Waterfall mouse activation')
}

async function run() {
  const browser = await chromium.launch()
  const page = await browser.newPage()
  const port = process.env.PORT || 5176
  await page.goto(`http://localhost:${port}`)
  await page.getByRole('button', { name: 'Get Started' }).waitFor()

  // 1. Verify absence of role="application" on root/container
  const appRoleCount = await page.locator('[role="application"]').count()
  if (appRoleCount > 0) {
    throw new Error(`Accessibility violation: found ${appRoleCount} elements with role="application" (breaks screen readers)`)
  }
  console.log('✓ No invalid role="application" attributes found')

  // 2. Verify Skip to Main Content link
  const skipLink = page.locator('a[href="#main-content"]')
  const skipCount = await skipLink.count()
  if (skipCount === 0) {
    throw new Error('Accessibility violation: Skip to main content link missing')
  }
  console.log('✓ Skip to main content link present')

  // 3. Verify landmarks (main, header)
  const headerCount = await page.locator('header').count()
  const mainCount = await page.locator('main').count()
  if (headerCount === 0 || mainCount === 0) {
    throw new Error('Accessibility violation: Required landmarks (header, main) missing')
  }
  console.log('✓ Landmark regions verified (header, main)')

  // 4. Verify all visible buttons have accessible text, aria-label, or title
  const buttonAudit = await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('button'))
    const nameless = []
    for (const b of buttons) {
      if (b.offsetParent === null) continue // Skip hidden
      const text = b.innerText.trim()
      const ariaLabel = b.getAttribute('aria-label')?.trim()
      const title = b.getAttribute('title')?.trim()
      if (!text && !ariaLabel && !title) {
        nameless.push(b.outerHTML.slice(0, 80))
      }
    }
    return nameless
  })

  if (buttonAudit.length > 0) {
    throw new Error(`Accessibility violation: Found visible buttons without accessible name:\n  ${buttonAudit.join('\n  ')}`)
  }
  console.log('✓ All visible buttons have accessible names')

  await checkWaterfall(page)
  await browser.close()
  console.log('🎉 A11y tests passed successfully!')
}

run().catch((e) => {
  console.error(e)
  process.exit(1)
})
