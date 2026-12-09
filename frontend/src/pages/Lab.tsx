import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useCompare, usePredict } from '../api/hooks'
import { ChangeLedger, KIND_LABEL } from '../components/ChangeLedger'
import { EfficiencyMap } from '../components/EfficiencyMap'
import { BusLetter, IconDetails, IconGoals, IconNotes, IconReset, IconSliders, IconView } from '../components/Icons'
import { DOCK_PX, Dock, DockButton, Drawer, Immersive, StatStrip, WIDE_QUERY, useWide, type Stat } from '../components/Overlay'
import { ScenarioPanel } from '../components/ScenarioPanel'
import { applyOverrides, hasChanges, signed } from '../lib/busB'
import { fmt, inr, num } from '../lib/format'
import { applyPreset, PRESETS, verdict, type PresetId } from '../lib/powertrain'
import { validateScenario } from '../lib/scenario'
import { useScenario } from '../state/ScenarioContext'
import { blendLook, type Applied } from '../three/drivetrain'
import { focusCam, OVERVIEW, type LabCam } from '../lib/labCam'
import type { LabBusSpec } from '../three/LabStage'
import type { Change, Subsystem } from '../lib/powertrain'

const LabViewer = lazy(() => import('../three/LabStage').then((m) => ({ default: m.LabViewer })))
type Panel = 'bus' | 'presets' | 'changes' | 'map' | 'view' | 'notes' | null
const WIDTH: Record<Exclude<Panel, null>, number> = { bus: 340, presets: 420, changes: 440, map: 340, view: 300, notes: 380 }
const Z = 3.1, STEP_MS = 850
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion:reduce)').matches
const tone = (x: number, eps: number): 'up' | 'down' | 'none' => (x > eps ? 'up' : x < -eps ? 'down' : 'none')
const HOTKEY: Record<string, PresetId> = { '1': 'efficiency', '2': 'guardian', '3': 'co' }

export default function Lab() {
  const { scenario, valid } = useScenario()
  const wide = useWide()
  const [panel, setPanel] = useState<Panel>(() => (typeof matchMedia === 'function' && matchMedia(WIDE_QUERY).matches ? 'presets' : null))
  const shown: Panel = valid ? panel : 'bus'
  const toggle = (p: Exclude<Panel, null>) => setPanel((cur) => (cur === p ? null : p))
  const close = useCallback(() => setPanel(null), [])

  const [sel, setSel] = useState<PresetId | null>(null)
  const [applied, setApplied] = useState<Applied>({})
  const [done, setDone] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [focus, setFocus] = useState<Subsystem | null>(null)
  const [caption, setCaption] = useState<Change | null>(null)
  const [flashKey, setFlashKey] = useState(0)
  const [cam, setCam] = useState<LabCam>({ ...OVERVIEW, nonce: 0 })
  const [xray, setXray] = useState(true), [labels, setLabels] = useState(true)
  const timers = useRef<number[]>([])
  const clear = useCallback(() => { timers.current.forEach(clearTimeout); timers.current = [] }, [])
  useEffect(() => clear, [clear])
  const fly = useCallback((c: Omit<LabCam, 'nonce'>) => setCam((o) => ({ ...c, nonce: o.nonce + 1 })), [])

  const base = useMemo(() => applyPreset(scenario, 'base'), [scenario])
  const out = useMemo(() => (sel ? applyPreset(scenario, sel) : base), [scenario, sel, base])
  const total = out.changes.length
  const progress = total ? done / total : 0
  const preset = PRESETS.find((p) => p.id === sel) ?? null

  const finish = useCallback(() => { clear(); setPlaying(false); setFocus(null); setCaption(null); fly(OVERVIEW) }, [clear, fly])
  const play = useCallback((id: PresetId) => {
    clear(); setSel(id); setPanel(null)
    const o = applyPreset(scenario, id)
    if (reduced()) { setApplied(Object.fromEntries(o.changes.map((c) => [c.subsystem, 1]))); setDone(o.changes.length); setPlaying(false); return }
    setApplied({}); setDone(0); setPlaying(true); fly(OVERVIEW)
    o.changes.forEach((c, i) => timers.current.push(window.setTimeout(() => {
      setApplied((a) => ({ ...a, [c.subsystem]: 1 })); setDone(i + 1); setFocus(c.subsystem); setFlashKey((k) => k + 1)
      setCaption(c); fly(focusCam(c.subsystem, Z))
    }, 600 + i * STEP_MS)))
    timers.current.push(window.setTimeout(() => { setPlaying(false); setFocus(null); setCaption(null); fly(OVERVIEW) }, 600 + o.changes.length * STEP_MS + 500))
  }, [scenario, clear, fly])
  const stock = useCallback(() => { clear(); setSel(null); setApplied({}); setDone(0); setPlaying(false); setFocus(null); setCaption(null); fly(OVERVIEW) }, [clear, fly])

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (e.metaKey || e.ctrlKey || e.altKey || (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.tagName === 'BUTTON' || t.isContentEditable))) return
      const k = e.key.toLowerCase()
      if (HOTKEY[k]) play(HOTKEY[k])
      else if (k === ' ' && sel) { e.preventDefault(); play(sel) }
      else if (k === 'b') stock()
      else if (k === 'x') setXray((v) => !v)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [play, stock, sel])

  // Bus B = Bus A with the levers this preset changes; the engine (not this page) says what that does to battery life and cost
  const busB = useMemo(() => applyOverrides(scenario, out.diff), [scenario, out])
  const run = valid && sel != null && hasChanges(out.diff) && Object.keys(validateScenario(busB)).length === 0
  const predA = usePredict(valid ? scenario : null)
  const predB = usePredict(run ? busB : null)
  const cmp = useCompare(run ? scenario : null, run ? busB : null)

  const looks = useMemo(() => blendLook(base.look, out.look, applied), [base, out, applied])
  const buses: LabBusSpec[] = [
    { key: 'a', label: 'Bus A · stock', offsetZ: -Z, look: base.look, heatRiseC: scenario.heat_rise_c, focus: null, flashKey: 0, caption: null, parts: false },
    { key: 'b', label: sel ? `Bus B · ${preset?.title}` : 'Bus B · stock', offsetZ: Z, look: looks, heatRiseC: scenario.heat_rise_c, focus, flashKey, caption: null, parts: true },
  ]

  // numbers: the machine's come from the illustrative model, filling in as the sequence applies each change; battery life and cost come from the engine once the sequence ends
  const lerp = (a: number, b: number) => a + (b - a) * progress
  const kwhB = lerp(base.kwhPerKm, out.kwhPerKm), regenB = lerp(base.regenKwhDay, out.regenKwhDay), wearB = lerp(100, out.brakeWear)
  const pa = valid ? predA.data : undefined
  const ready = !!sel && !playing && !!cmp.data && !!predB.data && !!pa
  const hasElec = pa?.cost.electricity != null
  const totalOf = (x: NonNullable<typeof pa>) => num(x.cost.total_cost_per_km_p50) ?? num(x.cost.cost_per_km_p50)
  const costA = pa ? (hasElec ? totalOf(pa) : num(pa.cost.cost_per_km_p50)) : null
  const costB = ready ? (hasElec ? totalOf(predB.data!) : num(predB.data!.cost.cost_per_km_p50)) : costA
  const mA = pa ? num(pa.replacement.months_p50) : null
  const horizon = scenario.horizon_years * 12
  const mBraw = ready ? num(cmp.data!.replacements[1].months_p50) : mA
  const beyond = ready && mBraw == null   // the optimised pack outlasts the model's horizon, so only a lower bound exists
  const mB = beyond ? horizon : mBraw
  const rngOf = (x: typeof pa) => (x ? (num(x.range.new_pack_range_km) ?? 0) * scenario.threshold : null)
  const rngA = rngOf(pa), rngB = ready ? rngOf(predB.data) : rngA
  const energyPct = (kwhB / base.kwhPerKm - 1) * 100
  const lifeYears = ready && mA != null && mB != null ? (mB - mA) / 12 : null
  const rupees = ready && costA != null && costB != null ? costB - costA : null
  const verdictText = sel && !playing ? verdict({ energyPct, lifeYears, rupees, lifeAtLeast: beyond }) : ''

  const stats: Stat[] = [
    { label: 'Energy per km', value: fmt(kwhB, 2), unit: 'kWh', sub: sel ? `${signed(energyPct, 0)} % vs Bus A` : undefined, tone: sel ? tone(-energyPct, 0.4) : 'none' },
    { label: 'Regenerated per day', value: fmt(regenB, 0), unit: 'kWh', sub: sel ? `${signed(regenB - base.regenKwhDay, 0)} kWh` : undefined, tone: sel ? tone(regenB - base.regenKwhDay, 0.4) : 'none' },
    { label: 'Friction brake wear', value: fmt(wearB, 0), unit: '%', sub: sel ? `${signed(wearB - 100, 0)} points` : 'Stock = 100', tone: sel ? tone(100 - wearB, 0.4) : 'none' },
    { label: 'Replace around', value: mB == null ? '–' : `${beyond ? '>' : ''}${fmt(mB / 12, 1)}`, unit: 'years', sub: lifeYears != null && Math.abs(lifeYears) >= 0.05 ? `${beyond ? 'at least ' : ''}${signed(lifeYears, 1)} years` : undefined, tone: lifeYears != null ? tone(lifeYears, 0.05) : 'none' },
    { label: hasElec ? 'Cost per km, with electricity' : 'Cost per km', value: costB == null ? '–' : inr(costB, 2), sub: rupees != null && Math.abs(rupees) >= 0.005 ? `${rupees < 0 ? '−' : '+'}₹${Math.abs(rupees).toFixed(2)} per km` : costA == null ? 'Enter a battery price' : undefined, tone: rupees != null ? tone(-rupees, 0.005) : 'none' },
    { label: 'Range at replacement', value: fmt(rngB), unit: 'km', sub: rngA != null && rngB != null && Math.abs(rngB - rngA) >= 0.5 ? signed(rngB - rngA, 0, ' km') : undefined, tone: rngA != null && rngB != null ? tone(rngB - rngA, 0.5) : 'none' },
  ]
  const busy = !!sel && !playing && run && !ready
  const inset = wide && shown ? DOCK_PX + WIDTH[shown] : 0
  const stage = (
    <Suspense fallback={<div className="skel full" role="status" aria-busy="true" aria-label="Loading 3D view" />}>
      <LabViewer buses={buses} cam={cam} insetLeft={inset} xray={xray} labels={labels} ariaLabel={`3D comparison of a stock electric bus and an optimised bus. ${sel ? `Optimisation applied: ${preset?.title}. ${total} changes.` : 'No optimisation applied yet.'}`} />
    </Suspense>
  )

  return (
    <Immersive stage={stage}>
      <div className="imm-top">
        <div className="imm-tl">
          <Dock>
            <DockButton label="Bus A" active={shown === 'bus'} onClick={() => toggle('bus')}><BusLetter l="A" /></DockButton>
            <DockButton label="Optimise" active={shown === 'presets'} onClick={() => toggle('presets')}><IconGoals /></DockButton>
            <DockButton label="Changes" active={shown === 'changes'} onClick={() => toggle('changes')} badge={undefined}><IconDetails /></DockButton>
            <DockButton label="Motor map" active={shown === 'map'} onClick={() => toggle('map')}><IconSliders /></DockButton>
            <DockButton label="View" active={shown === 'view'} onClick={() => toggle('view')}><IconView /></DockButton>
            <DockButton label="Notes" active={shown === 'notes'} onClick={() => toggle('notes')}><IconNotes /></DockButton>
          </Dock>
        </div>
        <div className="imm-tr">
          <StatStrip title={sel ? `Bus B · ${preset?.title}` : 'Bus B'} hint={sel ? undefined : 'Pick an optimisation to change Bus B'} stats={stats} busy={busy || playing} />
        </div>
      </div>

      <Drawer open={shown === 'bus'} title="Bus A · your scenario" width={WIDTH.bus} onClose={close}>
        <p className="note">Bus A is the stock bus. Bus B starts identical, then each optimisation changes parts of it.</p>
        <ScenarioPanel drawer />
      </Drawer>
      <Drawer open={shown === 'presets'} title="Optimise the bus" width={WIDTH.presets} onClose={close}>
        <p className="note" style={{ marginTop: 0 }}>Each optimisation changes real parts of the machine: software, firmware or hardware. Pick one and watch Bus B change.</p>
        <div className="labcards">
          {PRESETS.map((p, i) => {
            const o = applyPreset(scenario, p.id)
            const n = (k: string) => o.changes.filter((c) => c.kind === k).length
            return (
              <article key={p.id} className={`pcard${sel === p.id ? ' on' : ''}`}>
                <div className="hd"><div><h3>{p.title}</h3><div className="sub">{p.tag}</div></div><kbd className="hk" aria-hidden="true">{i + 1}</kbd></div>
                <p className="psum">{p.promise}</p>
                <p className="lab-mix" aria-label="Changes">{n('software') > 0 && <span className="kind software">{n('software')} software</span>}{n('firmware') > 0 && <span className="kind firmware">{n('firmware')} firmware</span>}{n('hardware') > 0 && <span className="kind hardware">{n('hardware')} hardware</span>}</p>
                <p className="note" style={{ margin: 0 }}>{p.blurb}</p>
                <button className="btn primary" onClick={() => play(p.id)} aria-label={`${sel === p.id ? 'Replay' : 'Apply'} ${p.title}`}>{sel === p.id ? 'Replay on Bus B' : 'Apply to Bus B'}</button>
              </article>
            )
          })}
        </div>
      </Drawer>
      <Drawer open={shown === 'changes'} title="Changes made to Bus B" width={WIDTH.changes} onClose={close}>
        <ChangeLedger changes={out.changes} done={done} />
      </Drawer>
      <Drawer open={shown === 'map'} title="Motor efficiency map" width={WIDTH.map} onClose={close}>
        <p className="note" style={{ marginTop: 0 }}>Brighter squares waste less energy. The dots are where the drive cycle runs the motor. Retuning the control map moves the dots into the bright island.</p>
        <EfficiencyMap optimised={!!sel && sel !== 'guardian' && progress > 0.2} />
        <p className="note">Illustrative model, not measured on a bus.</p>
      </Drawer>
      <Drawer open={shown === 'view'} title="View" width={WIDTH.view} onClose={close}>
        <div className="viewp">
          <label className="switch"><input type="checkbox" checked={xray} onChange={(e) => setXray(e.target.checked)} /><span>See inside the body (X)</span></label>
          <label className="switch"><input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} /><span>Part labels</span></label>
          <div className="seg" role="group" aria-label="Camera">
            {([['Both buses', OVERVIEW], ['Motor', focusCam('motor', Z)], ['Battery', focusCam('pack', Z)], ['Software', focusCam('controller', Z)]] as const).map(([l, c]) => <button key={l} aria-pressed="false" onClick={() => fly(c)}>{l}</button>)}
          </div>
          <p className="note">Drag to turn, scroll to zoom. Keys: 1 2 3 pick an optimisation, Space replays, B returns to stock.</p>
        </div>
      </Drawer>
      <Drawer open={shown === 'notes'} title="Notes" width={WIDTH.notes} onClose={close}>
        <div className="notes">
          <section><h3>What is real here</h3><p className="note">Battery life, replacement year, range and cost per km come from the NREL-based engine, the same one as every other page. This page sends Bus B's changed settings (energy use, charge cap, pack heat rise, charge start) to that engine.</p></section>
          <section><h3>What is illustrative</h3><p className="note">The motor map, regeneration, brake blending and firmware effects are a small assumed model, not measured on a bus. They decide how much each change moves the engine's inputs. The sizes of those moves are assumptions and are meant to show the method, not to promise a result.</p></section>
          <section><h3>Not yet validated on buses</h3><p className="note">No public data exists for in-service bus packs. Replacing the assumed numbers with logged bus data (drive cycle, power, pack temperature) is the next step.</p></section>
        </div>
      </Drawer>

      <div className="imm-bottom">
        {sel && playing && (
          <div className="lab-live" role="status" aria-live="polite">
            <small>Applying change {Math.max(done, 1)} of {total}</small>
            {caption && <p className="glass lab-capbig"><span className={`kind ${caption.kind}`}>{KIND_LABEL[caption.kind]}</span><b>{caption.parameter}</b><span className="chg"><s>{caption.from}</s> → <em>{caption.to}</em></span></p>}
          </div>
        )}
        <div className="lab-bar glass" role="group" aria-label="Optimisations">
          {PRESETS.map((p, i) => <button key={p.id} className={`lab-pick${sel === p.id ? ' on' : ''}`} onClick={() => play(p.id)} aria-pressed={sel === p.id}><kbd aria-hidden="true">{i + 1}</kbd>{p.title}</button>)}
          {playing && <button className="btn sm" onClick={() => { finish(); setApplied(Object.fromEntries(out.changes.map((c) => [c.subsystem, 1]))); setDone(total) }}>Skip</button>}
          {sel && !playing && <button className="btn sm" onClick={() => play(sel)}>Replay</button>}
          {sel && <button className="btn sm" onClick={stock} aria-label="Back to stock"><IconReset /> Stock</button>}
        </div>
        {verdictText && <p className="lab-verdict glass" role="status"><b>{preset?.title}:</b> {verdictText}</p>}
        {!sel && <p className="imm-hint">Pick an optimisation (1 2 3) · drag to turn · scroll to zoom</p>}
      </div>
    </Immersive>
  )
}
