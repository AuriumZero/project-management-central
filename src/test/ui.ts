import { screen } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'

/** Turns on the plan's extra task columns from the Options menu, if they're not on already. */
export async function showColumns(user: UserEvent) {
  await user.click(screen.getByRole('button', { name: 'Options ▾' }))
  const item = screen.getByRole('menuitemcheckbox', { name: /Task columns/ })
  if (item.getAttribute('aria-checked') === 'true') await user.keyboard('{Escape}')
  else await user.click(item)
}
