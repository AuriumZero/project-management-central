import { expect, test } from '@playwright/test'

test.describe('Demo mode', () => {
  test('opens the demo program and tours its main views', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto('./?demo')

    await expect(page.getByRole('region', { name: 'Demo' })).toContainText('never touches your own projects')
    await expect(page.getByRole('heading', { level: 1, name: 'Digital launch' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Program status' })).toBeVisible()

    const stops = page.getByRole('navigation', { name: 'Things to try' })
    await stops.getByRole('button', { name: 'Program timeline' }).click()
    await expect(page.getByRole('tab', { name: 'Timeline' })).toHaveAttribute('aria-selected', 'true')

    await stops.getByRole('button', { name: 'Gantt & critical path' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Website relaunch' })).toBeVisible()
    await expect(page.locator('.bar.crit').first()).toBeVisible()

    await stops.getByRole('button', { name: 'RAID log' }).click()
    await expect(page.getByRole('tab', { name: 'RAID log' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('input[value="New hosting account from IT"]')).toBeVisible()

    await stops.getByRole('button', { name: 'Earned value' }).click()
    await expect(page.getByText('CPI', { exact: true }).first()).toBeVisible()

    await stops.getByRole('button', { name: 'Change requests' }).click()
    await expect(page.getByText('Add a store locator page')).toBeVisible()

    await stops.getByRole('button', { name: 'Status report' }).click()
    await expect(page.getByRole('dialog', { name: 'Status report' }).getByLabel('Report text')).toHaveValue(/^Website relaunch/)
    expect(errors).toEqual([])
  })

  test('keeps demo edits in the tab, apart from your own projects', async ({ page }) => {
    // Your own data first: the regular app saves its sample project.
    await page.goto('./')
    await expect(page.getByRole('heading', { level: 1, name: 'Website relaunch (example)' })).toBeVisible()
    const own = await page.evaluate(() => localStorage.getItem('pmc.v1'))
    expect(own).toContain('Website relaunch (example)')

    await page.getByRole('link', { name: 'Explore the demo' }).click()
    await expect(page).toHaveURL(/\?demo$/)
    await page.getByRole('navigation', { name: 'Projects' }).getByText('Mobile app').click()
    await page.getByRole('button', { name: '+ New project' }).click()
    await page.getByLabel('Name').fill('Demo-only project')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Demo-only project' })).toBeVisible()

    // A reload keeps the demo's changes; your own data hasn't moved.
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: 'Demo-only project' })).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('pmc.v1'))).toBe(own)

    // Reset puts the sample back.
    await page.getByRole('button', { name: 'Reset demo' }).click()
    await expect(page.getByRole('navigation', { name: 'Projects' }).getByText('Demo-only project')).toHaveCount(0)

    // Leaving goes back to your own projects.
    await page.getByRole('button', { name: 'Leave demo' }).click()
    await expect(page).not.toHaveURL(/demo/)
    await expect(page.getByRole('heading', { level: 1, name: 'Website relaunch (example)' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Demo' })).toHaveCount(0)
  })
})
