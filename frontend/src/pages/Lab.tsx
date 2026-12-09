import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useCompare, usePredict } from '../api/hooks'
import { ChangeLedger, KIND_LABEL } from '../components/ChangeLedger'
import { EnergyFlow } from '../components/EnergyFlow'
import { BusLetter, IconDetails, IconGoals, IconNotes, IconReport, IconReset, IconView } from '../components/Icons'
import { DOCK_PX, Dock, DockButton, Drawer, Immersive, StatStrip, WIDE_QUERY, useWide, type Stat } from '../components/Overlay'
import { ScenarioPanel } from '../components/ScenarioPanel'
import { applyOverrides, hasChanges, signed } from '../lib/busB'
import { fmt, inr, num } from '../lib/format'
import { energySplit, applyPreset, PRESETS, verdict, type Change, type PresetId, type Split, type Subsystem } from '../lib/powertrain'
import { validateScenario } from '../lib/scenario'
import { useScenario } from '../state/ScenarioContext'
import { blendLook, type Applied } from '../three/drivetrain'
import { BUS_Z, driveCycle, focusCam, LAB_VIEWS, labTime, OVERVIEW, PARTS, type LabCam, type LabView, type LabViewId, type PartId } from '../lib/labCam'
import type { LabBusSpec } from '../three/LabStage'

const LabViewer = lazy(() => import('../three/LabStage').then((m) => ({ default: m.LabViewer })))
type Panel = 'bus' | 'presets' | 'changes' | 'parts' | 'energy' | 'notes' | null
const WIDTH: Record<Exclude<Panel, null>, number> = { bus: 340, presets: 430, changes: 440, parts: 400, energy: 380, notes: 380 }
const Z = BUS_Z, STEP_MS = 850
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion:reduce)').matches
const tone = (x: number, eps: number): 'up' | 'down' | 'none' => (x > eps ? 'up' : x < -eps ? 'down' : 'none')
const HOTKEY: Record<string, PresetId> = { '1': 'efficiency', '2': 'guardian', '3': 'co' }
/** Which parts of the drawing a change belongs to in the Parts list. */
const PART_OF: Record<Subsystem, PartId> = { motor: 'motor', inverter: 'inverter', regen: 'brakes', brakes: 'brakes', pack: 'pack', charger: 'pack', cooling: 'cooling', controller: 'controller' }
const mixOf = (changes: Change[]) => (['software', 'firmware', 'hardware'] as const).map((k) => ({ k, n: changes.filter((c) => c.kind === k).length })).filter((x) => x.n > 0)
const lerpSplit = (a: Split, b: Split, t: number): Split => Object.fromEntries((Object.keys(a) as (keyof Split)[]).map((k) => [k, a[k] + (b[k] - a[k]) * t])) as Split

/** The drive loop's phase, as words and a playhead, so what the machine is doing on screen has a name. Reads the same clock as the 3D scene. */
function CycleHud() {
  const [c, setC] = useState(() => driveCycle(labTime()))
  useEffect(() => { if (reduced()) return; const id = window.setInterval(() => setC(driveCycle(labTime())), 150); return () => clearInterval(id) }, [])
  const text = c.phase === 'Braking' ? 'Braking: motor works as a generator, energy returns to the battery' : c.phase === 'Accelerating' ? 'Accelerating: battery feeds the motor' : c.phase === 'Cruising' ? 'Cruising: a steady push from the motor' : 'Stopped at the stop'
  return (
    <div className={`lab-hud glass ph-${c.phase.toLowerCase()}`} role="img" aria-label={`Drive loop: ${text}`}>
      <span className="ph"><i />{c.phase}</span>
      <span className="sp"><b>{Math.round(c.speed * 50)}</b> km/h</span>
      <span className="tl" aria-hidden="true"><i className="a" /><i className="c" /><i className="b" /><i className="s" /><em style={{ left: `${(c.u / 20) * 100}%` }} /></span>
      <span className="tx">{text}</span>
    </div>
  )
}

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
  const [view, setView] = useState<LabView>(LAB_VIEWS[0])
  const [cam, setCam] = useState<LabCam>({ ...OVERVIEW, nonce: 0 })
  const [solid, setSolid] = useState(false), [labels, setLabels] = useState(true)
  const [openCard, setOpenCard] = useState<PresetId | null>(null)
  const [activePart, setActivePart] = useState<PartId | null>(null)
  const timers = useRef<number[]>([])
  const viewRef = useRef<LabView>(LAB_VIEWS[0])
  const clear = useCallback(() => { timers.current.forEach(clearTimeout); timers.current = [] }, [])
  useEffect(() => clear, [clear])
  const fly = useCallback((c: Omit<LabCam, 'nonce'>) => setCam((o) => ({ ...c, nonce: o.nonce + 1 })), [])
  const pickView = useCallback((id: LabViewId) => { const v = LAB_VIEWS.find((x) => x.id === id) ?? LAB_VIEWS[0]; viewRef.current = v; setView(v); setActivePart(null); fly(v.cam) }, [fly])

  const base = useMemo(() => applyPreset(scenario, 'base'), [scenario])
  const out = useMemo(() => (sel ? applyPreset(scenario, sel) : base), [scenario, sel, base])
  const total = out.changes.length
  const progress = total ? done / total : 0
  const preset = PRESETS.find((p) => p.id === sel) ?? null

  const finish = useCallback(() => { clear(); setPlaying(false); setFocus(null); setCaption(null); fly(viewRef.current.cam) }, [clear, fly])
  const play = useCallback((id: PresetId) => {
    clear(); setSel(id); setOpenCard(id); setActivePart(null)
    if (!wide) setPanel(null)
    const o = applyPreset(scenario, id)
    if (reduced()) { setApplied(Object.fromEntries(o.changes.map((c) => [c.subsystem, 1]))); setDone(o.changes.length); setPlaying(false); return }
    setApplied({}); setDone(0); setPlaying(true); fly(viewRef.current.cam)
    o.changes.forEach((c, i) => timers.current.push(window.setTimeout(() => {
      setApplied((a) => ({ ...a, [c.subsystem]: 1 })); setDone(i + 1); setFocus(c.subsystem); setFlashKey((k) => k + 1)
      setCaption(c); fly(focusCam(c.subsystem, Z))
    }, 600 + i * STEP_MS)))
    timers.current.push(window.setTimeout(() => { setPlaying(false); setFocus(null); setCaption(null); fly(viewRef.current.cam) }, 600 + o.changes.length * STEP_MS + 500))
  }, [scenario, clear, fly, wide])
  const stock = useCallback(() => { clear(); setSel(null); setApplied({}); setDone(0); setPlaying(false); setFocus(null); setCaption(null); fly(viewRef.current.cam) }, [clear, fly])
  // keep the card being applied, and the row being changed, in view inside the drawer
  useEffect(() => {
    if (!sel || shown !== 'presets') return
    const el = document.querySelector<HTMLElement>(done > 0 && playing ? `#chg-${sel} li.now` : `#card-${sel}`)
    el?.scrollIntoView?.({ block: done > 0 && playing ? 'nearest' : 'start', behavior: reduced() ? 'auto' : 'smooth' })
  }, [sel, done, playing, shown])
  const lookAt = useCallback((id: PartId) => { setActivePart(id); fly(focusCam(id, Z)); if (!wide) setPanel(null) }, [fly, wide])
  const onPart = useCallback((id: PartId) => { setActivePart(id); fly(focusCam(id, Z)); setPanel('parts') }, [fly])

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (e.metaKey || e.ctrlKey || e.altKey || (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.tagName === 'BUTTON' || t.isContentEditable))) return
      const k = e.key.toLowerCase()
      if (HOTKEY[k]) play(HOTKEY[k])
      else if (k === ' ' && sel) { e.preventDefault(); play(sel) }
      else if (k === 'b') stock()
      else if (k === 'x') setSolid((v) => !v)
      else if (k === 'v') pickView(LAB_VIEWS[(LAB_VIEWS.findIndex((v) => v.id === viewRef.current.id) + 1) % LAB_VIEWS.length].id)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [play, stock, sel, pickView])

  // Bus B = Bus A with the levers this preset changes; the engine (not this page) says what that does to battery life and cost
  const busB = useMemo(() => applyOverrides(scenario, out.diff), [scenario, out])
  const run = valid && sel != null && hasChanges(out.diff) && Object.keys(validateScenario(busB)).length === 0
  const predA = usePredict(valid ? scenario : null)
  const predB = usePredict(run ? busB : null)
  const cmp = useCompare(run ? scenario : null, run ? busB : null)

  const looks = useMemo(() => blendLook(base.look, out.look, applied), [base, out, applied])
  const buses: LabBusSpec[] = [
    { key: 'a', label: 'Bus A · stock', offsetZ: -Z, look: base.look, heatRiseC: scenario.heat_rise_c, focus: null, flashKey: 0, parts: false },
    { key: 'b', label: sel ? `Bus B · ${preset?.title}` : 'Bus B · stock', offsetZ: Z, look: looks, heatRiseC: scenario.heat_rise_c, focus, flashKey, parts: true },
  ]

  // numbers: the machine's come from the illustrative model, filling in as the sequence applies each change; battery life and cost come from the engine once the sequence ends
  const lerp = (a: number, b: number) => a + (b - a) * progress
  const kwhB = lerp(base.kwhPerKm, out.kwhPerKm), regenB = lerp(base.regenKwhDay, out.regenKwhDay), wearB = lerp(100, out.brakeWear)
  const splitA = useMemo(() => energySplit(scenario.kwh_per_km, 'base'), [scenario.kwh_per_km])
  const splitB = useMemo(() => lerpSplit(splitA, energySplit(scenario.kwh_per_km, sel ?? 'base'), progress), [splitA, scenario.kwh_per_km, sel, progress])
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
      <LabViewer buses={buses} cam={cam} insetLeft={inset} shell={solid ? 0.6 : view.shell} dim={view.dim} labels={labels} onPart={onPart} activePart={activePart} ariaLabel={`3D comparison of a stock electric bus and an optimised bus. View: ${view.label}. ${sel ? `Optimisation applied: ${preset?.title}. ${total} changes.` : 'No optimisation applied yet.'}`} />
    </Suspense>
  )

  const partChanges = (id: PartId) => out.changes.map((c, i) => ({ c, i })).filter(({ c }) => PART_OF[c.subsystem] === id)

  return (
    <Immersive stage={stage}>
      <div className="imm-top">
        <div className="imm-tl">
          <Dock>
            <DockButton label="Bus A" active={shown === 'bus'} onClick={() => toggle('bus')}><BusLetter l="A" /></DockButton>
            <DockButton label="Optimise" active={shown === 'presets'} onClick={() => toggle('presets')}><IconGoals /></DockButton>
            <DockButton label="Changes" active={shown === 'changes'} onClick={() => toggle('changes')}><IconReport /></DockButton>
            <DockButton label="Parts" active={shown === 'parts'} onClick={() => toggle('parts')}><IconView /></DockButton>
            <DockButton label="Energy" active={shown === 'energy'} onClick={() => toggle('energy')}><IconDetails /></DockButton>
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
        <p className="note" style={{ marginTop: 0 }}>Each optimisation changes real parts of the machine: software, firmware or hardware. Pick one, then open <b>What changes</b> to see every change as it is made.</p>
        <div className="labcards">
          {PRESETS.map((p, i) => {
            const o = applyPreset(scenario, p.id)
            const isSel = sel === p.id, isOpen = openCard === p.id
            return (
              <article key={p.id} id={`card-${p.id}`} className={`pcard${isSel ? ' on' : ''}`}>
                <div className="hd"><div><h3>{p.title}</h3><div className="sub">{p.tag}</div></div><kbd className="hk" aria-hidden="true">{i + 1}</kbd></div>
                <p className="psum">{p.promise}</p>
                <p className="lab-mix" aria-label="Changes">{mixOf(o.changes).map((m) => <span key={m.k} className={`kind ${m.k}`}>{m.n} {m.k}</span>)}</p>
                <p className="note" style={{ margin: 0 }}>{p.blurb}</p>
                <button className="btn primary" onClick={() => play(p.id)} aria-label={`${isSel ? 'Replay' : 'Apply'} ${p.title}`}>{isSel ? 'Replay on Bus B' : 'Apply to Bus B'}</button>
                <button className="lab-drop" aria-expanded={isOpen} aria-controls={`chg-${p.id}`} onClick={() => setOpenCard(isOpen ? null : p.id)}>
                  <span>What changes <em>({o.changes.length})</em>{isSel && playing && <strong> · applying {Math.max(done, 1)} of {total}</strong>}</span>
                  <svg width="12" height="12" viewBox="0 0 10 10" aria-hidden="true" style={{ transform: isOpen ? 'rotate(180deg)' : undefined }}><path d="M2 3.5 5 6.5l3-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
                {isOpen && (
                  <ol id={`chg-${p.id}`} className="lab-chg" aria-label={`Changes in ${p.title}`}>
                    {o.changes.map((c, ci) => {
                      const state = !isSel ? 'idle' : playing && ci === done - 1 ? 'now' : ci < done ? 'done' : 'wait'
                      return (
                        <li key={`${c.subsystem}-${c.parameter}`} className={state}>
                          <i className="dot" aria-label={state === 'done' ? 'Applied' : state === 'now' ? 'Applying now' : state === 'wait' ? 'Waiting' : 'Not applied'} />
                          <span className={`kind ${c.kind}`}>{KIND_LABEL[c.kind]}</span>
                          <b>{c.parameter}</b>
                          <span className="cv"><s>{c.from}</s> → <em>{c.to}</em></span>
                        </li>
                      )
                    })}
                  </ol>
                )}
              </article>
            )
          })}
        </div>
      </Drawer>

      <Drawer open={shown === 'changes'} title="Changes made to Bus B" width={WIDTH.changes} onClose={close}>
        <ChangeLedger changes={out.changes} done={done} />
      </Drawer>

      <Drawer open={shown === 'parts'} title="What is what" width={WIDTH.parts} onClose={close}>
        <p className="note" style={{ marginTop: 0 }}>The numbers match the tags on Bus B. Press <b>Look</b> to fly the camera to a part.</p>
        <ul className="lab-legend" aria-label="Colour key">
          <li><i style={{ background: '#FACC15' }} />Power from battery to motor</li>
          <li><i style={{ background: '#34D399' }} />Braking energy returning</li>
          <li><i style={{ background: '#38BDF8' }} />Coolant</li>
          <li><i style={{ background: '#EF4444' }} />Energy lost as heat</li>
          <li><i style={{ background: '#FB923C' }} />Friction brakes heating</li>
          <li><i style={{ background: '#E4E4E7' }} />Data from the software</li>
        </ul>
        <ol className="lab-parts">
          {PARTS.map((p) => {
            const list = partChanges(p.id)
            return (
              <li key={p.id} className={activePart === p.id ? 'on' : ''}>
                <div className="ph"><i>{p.num}</i><b>{p.name}</b><button className="btn sm" onClick={() => lookAt(p.id)} aria-label={`Look at ${p.name}`}>Look</button></div>
                <p>{p.what}</p>
                <small>{p.reads}</small>
                {sel ? (
                  list.length > 0 && (
                    <ul className="pc" aria-label={`${p.name} changes`}>
                      {list.map(({ c, i }) => <li key={c.parameter} className={i < done ? 'on' : ''}><b>{c.parameter}</b><span><s>{c.from}</s> → <em>{c.to}</em></span></li>)}
                    </ul>
                  )
                ) : <small className="dim">Unchanged on both buses. Pick an optimisation to see what changes here.</small>}
              </li>
            )
          })}
        </ol>
      </Drawer>

      <Drawer open={shown === 'energy'} title="Where the energy goes" width={WIDTH.energy} onClose={close}>
        <EnergyFlow stock={splitA} now={splitB} stockEta={base.motorEfficiency} nowEta={lerp(base.motorEfficiency, out.motorEfficiency)} optimised={!!sel && progress > 0} />
      </Drawer>

      <Drawer open={shown === 'notes'} title="Notes" width={WIDTH.notes} onClose={close}>
        <div className="notes">
          <section><h3>What is real here</h3><p className="note">Battery life, replacement year, range and cost per km come from the NREL-based engine, the same one as every other page. This page sends Bus B's changed settings (energy use, charge cap, pack heat rise, charge start) to that engine.</p></section>
          <section><h3>What is illustrative</h3><p className="note">The motor, regeneration, brake blending and firmware effects, and the energy breakdown, are a small assumed model, not measured on a bus. They decide how much each change moves the engine's inputs. The sizes of those moves are assumptions and are meant to show the method, not to promise a result.</p></section>
          <section><h3>Not yet validated on buses</h3><p className="note">No public data exists for in-service bus packs. Replacing the assumed numbers with logged bus data (drive cycle, power, pack temperature) is the next step.</p></section>
          <section><h3>Keys</h3><p className="note">1 2 3 pick an optimisation · Space replays · B returns to stock · V next view · X solid body.</p></section>
        </div>
      </Drawer>

      <div className="imm-bottom">
        {sel && playing && (
          <div className="lab-live" role="status" aria-live="polite">
            <small>Applying change {Math.max(done, 1)} of {total}</small>
            {caption && <p className="glass lab-capbig"><span className={`kind ${caption.kind}`}>{KIND_LABEL[caption.kind]}</span><b>{caption.parameter}</b><span className="cv"><s>{caption.from}</s> → <em>{caption.to}</em></span></p>}
          </div>
        )}
        <CycleHud />
        <div className="lab-views glass" role="group" aria-label="View">
          {LAB_VIEWS.map((v) => <button key={v.id} className={view.id === v.id ? 'on' : ''} aria-pressed={view.id === v.id} title={v.hint} onClick={() => pickView(v.id)}>{v.label}</button>)}
          <span className="sep" aria-hidden="true" />
          <button className={labels ? 'on' : ''} aria-pressed={labels} onClick={() => setLabels((l) => !l)}>Tags</button>
          <button className={solid ? 'on' : ''} aria-pressed={solid} onClick={() => setSolid((s) => !s)}>Solid body</button>
        </div>
        <div className="lab-bar glass" role="group" aria-label="Optimisations">
          {PRESETS.map((p, i) => <button key={p.id} className={`lab-pick${sel === p.id ? ' on' : ''}`} onClick={() => play(p.id)} aria-pressed={sel === p.id}><kbd aria-hidden="true">{i + 1}</kbd>{p.title}</button>)}
          {playing && <button className="btn sm" onClick={() => { finish(); setApplied(Object.fromEntries(out.changes.map((c) => [c.subsystem, 1]))); setDone(total) }}>Skip</button>}
          {sel && !playing && <button className="btn sm" onClick={() => play(sel)}>Replay</button>}
          {sel && <button className="btn sm" onClick={stock} aria-label="Back to stock"><IconReset /> Stock</button>}
        </div>
        {verdictText && <p className="lab-verdict glass" role="status"><b>{preset?.title}:</b> {verdictText}</p>}
        {!sel && <p className="imm-hint">{view.hint} · pick an optimisation (1 2 3) · drag to turn · scroll to zoom</p>}
      </div>
    </Immersive>
  )
}
