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

  it('shows each optimisation\'s changes in a dropdown inside its card, and ticks them as they apply', async () => {
    mockApi(); renderApp('/lab')
    await userEvent.click(await screen.findByRole('button', { name: 'Optimise' }))
    const panel = await screen.findByRole('complementary', { name: 'Optimise the bus' })
    const drop = within(panel).getAllByRole('button', { name: /What changes/ })[0]
    expect(drop).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(drop)
    expect(drop).toHaveAttribute('aria-expanded', 'true')
    const list = within(panel).getByRole('list', { name: 'Changes in Efficiency Drive' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(5)
    expect(within(list).getByText('Inverter power stage')).toBeInTheDocument()
    expect(within(list).getAllByLabelText('Not applied')).toHaveLength(5)
  })

  it('names every part in the What is what panel and explains the colours', async () => {
    mockApi(); renderApp('/lab')
    await userEvent.click(await screen.findByRole('button', { name: 'Parts' }))
    const panel = await screen.findByRole('complementary', { name: 'What is what' })
    for (const n of ['Electric motor', 'Inverter', 'Brake discs', 'Battery', 'Cooling loop', 'Software controller']) expect(within(panel).getByText(n)).toBeInTheDocument()
    expect(within(panel).getByRole('list', { name: 'Colour key' })).toBeInTheDocument()
  })

  it('shows where the energy goes in plain words, and the view choices', async () => {
    mockApi(); renderApp('/lab')
    expect(await screen.findByRole('group', { name: 'View' })).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Energy' }))
    const panel = await screen.findByRole('complementary', { name: 'Where the energy goes' })
    expect(within(panel).getByText('Moves the bus')).toBeInTheDocument()
    expect(within(panel).getByText('Motor heat')).toBeInTheDocument()
  })
})
