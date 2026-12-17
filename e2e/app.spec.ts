import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/** Opens the regular app with its sample project on the plan. */
async function openPlan(page: Page) {
  await page.goto('./')
  await expect(page.getByRole('heading', { level: 1, name: 'Website relaunch (example)' })).toBeVisible()
  await page.getByRole('tab', { name: 'Plan & Gantt' }).click()
}

test('adds a task to the plan, draws its bar, and keeps it after a reload', async ({ page }) => {
  await openPlan(page)
  await page.getByRole('button', { name: '+ Task' }).click()
  await page.keyboard.type('Write launch email')
  // Tab commits the name (Enter would start another new row).
  await page.keyboard.press('Tab')
  const bar = page.locator('.bar[title^="Write launch email"]')
  await expect(bar).toBeVisible()

  // Undo takes it away and redo brings it back.
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(bar).toHaveCount(0)
  await page.getByRole('button', { name: 'Redo' }).click()
  await expect(bar).toBeVisible()

  await page.reload()
  await page.getByRole('tab', { name: 'Plan & Gantt' }).click()
  await expect(bar).toBeVisible()
})

test('drags a Gantt bar to move a task later', async ({ page }) => {
  await openPlan(page)
  const start = page.getByLabel('Start of Content migration')
  const before = await start.inputValue()
  const bar = page.locator('.bar[title^="Content migration"]')
  await bar.scrollIntoViewIfNeeded()
  // The chart scrolls to today as it opens: wait until the bar stops moving.
  let box = await bar.boundingBox()
  await expect.poll(async () => {
    const now = await bar.boundingBox()
    const still = !!now && !!box && now.x === box.x && now.y === box.y
    box = now
    return still
  }).toBe(true)
  if (!box) throw new Error('The bar is not on screen')
  // The chart opens scrolled to today, so grab the bar near its visible right end, clear of the resize handle.
  const x = box.x + box.width - 30
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 40, y, { steps: 5 })
  await page.mouse.move(x + 110, y, { steps: 5 })
  await page.mouse.up()
  await expect(start).not.toHaveValue(before)
  expect(await start.inputValue() > before).toBe(true)
})

test('moves a ticket across the board by dragging it', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('tab', { name: 'Tickets' }).click()
  const done = page.getByRole('region', { name: 'Done' })
  const card = page.getByRole('region', { name: 'To do' }).getByText('Pricing page wireframe')
  await card.dragTo(done)
  await expect(done.getByText('Pricing page wireframe')).toBeVisible()
})

test('adds a RAID log item and filters by type', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('tab', { name: 'RAID log' }).click()
  await page.getByRole('button', { name: '+ Item' }).click()
  await page.keyboard.type('Venue cancels')
  await page.keyboard.press('Enter')
  await expect(page.locator('input[value="Venue cancels"]')).toBeVisible()
  await page.getByRole('group', { name: 'Type' }).getByRole('button', { name: /^Issues/ }).click()
  await expect(page.locator('input[value="Venue cancels"]')).toHaveCount(0)
})

test('writes a status report and exports to Excel', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Status report' }).click()
  const dialog = page.getByRole('dialog', { name: 'Status report' })
  await expect(dialog.getByLabel('Report text')).toHaveValue(/Overall: (ON TRACK|AT RISK|OFF TRACK)/)
  await page.keyboard.press('Escape')

  await page.getByRole('tab', { name: 'Plan & Gantt' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export to Excel' }).click()
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/)

  const smartsheet = page.waitForEvent('download')
  await page.getByRole('button', { name: 'More export options' }).click()
  await page.getByRole('menuitem', { name: /Smartsheet-ready Excel/ }).click()
  expect((await smartsheet).suggestedFilename()).toMatch(/-smartsheet-.*\.xlsx$/)
})

test('switches to the dark theme and remembers it', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Dark' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
})

test('shows a plan row\'s tools on hover and flips labels that would run off the chart', async ({ page }) => {
  await page.goto('./?demo')
  await page.getByRole('navigation', { name: 'Projects' }).getByText('Website relaunch').first().click()
  await page.getByRole('tab', { name: 'Plan & Gantt' }).click()
  const edit = page.getByRole('button', { name: 'Edit Wireframes' })
  await expect(edit).toBeHidden()
  await page.locator('.g-name[data-row="5"]').hover()
  await expect(edit).toBeVisible()
  // Both date columns fit beside the names with no tools column.
  await expect(page.getByRole('columnheader', { name: 'Finish' })).toBeInViewport()
  await expect(page.locator('.bar .lbl.left').first()).toBeAttached()
})

test('fills in a RACI row by clicking and typing, and flags it until it has an A and an R', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('tab', { name: 'RACI' }).click()
  await page.getByRole('button', { name: 'Add rows' }).click()
  await page.getByLabel('Other activities, one per line').fill('Approve budget')
  await page.getByRole('dialog').getByRole('button', { name: 'Add rows' }).click()
  await page.getByRole('button', { name: '+ Person or role' }).click()
  await page.getByLabel('Names or roles, one per line').fill('Finance\nLegal')
  await page.getByRole('button', { name: 'Add columns' }).click()

  const row = page.getByRole('row', { name: /Approve budget/ })
  await expect(row).toContainText('No A')
  await page.getByRole('button', { name: 'Approve budget, Finance: blank' }).click()
  await page.getByRole('button', { name: 'Approve budget, Finance: Responsible' }).click()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('r')
  await expect(page.getByText('Every row has one A and at least one R.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approve budget, Legal: Responsible' })).toBeFocused()

  await page.reload()
  await expect(page.getByRole('button', { name: 'Approve budget, Finance: Accountable' })).toBeVisible()
})
