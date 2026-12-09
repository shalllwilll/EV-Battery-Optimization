import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setToken } from '../api/client'
import { mockApi, renderApp } from '../test/utils'

afterEach(() => { vi.unstubAllGlobals(); setToken(null) })

describe('Powertrain Lab', () => {
  it('shows the machine numbers and the three optimisations, and falls back to a plain card without WebGL', async () => {
    mockApi(); renderApp('/lab')
    expect(await screen.findByText('Regenerated per day')).toBeInTheDocument()
    expect(await screen.findByText('3D view is not available here')).toBeInTheDocument()
    const bar = screen.getByRole('group', { name: 'Optimisations' })
    for (const n of ['Efficiency Drive', 'Pack Guardian', 'Co-optimised']) expect(within(bar).getByRole('button', { name: new RegExp(n) })).toBeInTheDocument()
  })

  it('lists every change as software, firmware or hardware in the Changes panel after an optimisation is picked', async () => {
    mockApi(); renderApp('/lab')
    await userEvent.click(await screen.findByRole('button', { name: /Efficiency Drive/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Changes' }))
    const panel = await screen.findByRole('complementary', { name: 'Changes made to Bus B' })
    expect(within(panel).getByText('Inverter power stage')).toBeInTheDocument()
    expect(within(panel).getAllByText(/Software|Firmware|Hardware/).length).toBeGreaterThanOrEqual(4)
  })

  it('says what is illustrative and what comes from the engine', async () => {
    mockApi(); renderApp('/lab')
    await userEvent.click(await screen.findByRole('button', { name: 'Notes' }))
    const panel = await screen.findByRole('complementary', { name: 'Notes' })
    expect(within(panel).getByText(/small assumed model, not measured on a bus/)).toBeInTheDocument()
    expect(within(panel).getByText(/NREL-based engine/)).toBeInTheDocument()
  })
})
