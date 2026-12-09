import { Suspense, useEffect, useMemo, useRef, useState, type ElementRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Html, Line, OrbitControls, PerformanceMonitor } from '@react-three/drei'
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing'
import * as THREE from 'three'
import { buildBus, disposeRig, easePaint, paintHealth, setShellOpacity, updateMods } from './bus'
import { Floor, StageBoundary } from './BusStage'
import { updateShimmer } from './instruments'
import { buildDrivetrain, updateDrivetrain, type Look } from './drivetrain'
import { hasWebGL } from './webgl'
import { tempRGB } from '../lib/colors'
import { ANCHORS, LABEL_POS, OVERVIEW, PARTS, labTime, type LabCam, type PartId } from '../lib/labCam'
import type { Subsystem } from '../lib/powertrain'

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion:reduce)').matches

/** One of the two buses. `look` is where its machine should be right now; the scene eases toward it. */
export type LabBusSpec = {
  key: 'a' | 'b'; label: string; offsetZ: number; look: Look
  heatRiseC: number; focus: Subsystem | null; flashKey: number; parts: boolean
}

function Tag({ id, active, onPart }: { id: PartId; active: boolean; onPart: (id: PartId) => void }) {
  const part = PARTS.find((p) => p.id === id)!, [x, y, z] = LABEL_POS[id], a = ANCHORS[id]
  return (
    <>
      <Line points={[a, [x, y, z]]} color={active ? '#FACC15' : '#8E8E98'} lineWidth={1} transparent opacity={active ? 0.95 : 0.55} />
      <Html position={[x, y, z]} center zIndexRange={[6, 0]}>
        <button className={`lab-tag${active ? ' on' : ''}`} onClick={() => onPart(id)} aria-label={`${part.name}: show details`}><i>{part.num}</i>{part.name}</button>
      </Html>
    </>
  )
}

function LabBus({ spec, shell, dim, labels, onPart, activePart }: { spec: LabBusSpec; shell: number; dim: boolean; labels: boolean; onPart: (id: PartId) => void; activePart: PartId | null }) {
  const rig = useMemo(() => { const r = buildBus(12); r.depot.group.visible = false; r.lane.group.visible = true; return r }, [])
  const dt = useMemo(() => buildDrivetrain(rig), [rig])
  useEffect(() => () => disposeRig(rig), [rig])
  useEffect(() => { setShellOpacity(rig, shell) }, [rig, shell])
  // in the drivetrain views the roof and underfloor modules are taken away so nothing sits in front of the motor; the rear module stays
  useEffect(() => { [...rig.mods.roof, ...rig.mods.under].forEach((m) => { m.visible = !dim }) }, [rig, dim])
  const target = useMemo(() => new THREE.Color(), [])
  const flash = useRef(0), lastFlash = useRef(spec.flashKey), road = useRef(0), spin = useRef(0)
  useEffect(() => { const U = rig.U; U.mode.value = 1; U.glow.value = 1.3; U.socMin.value = 0.1; U.wear.value = 0; paintHealth(rig, 100, 80, tempRGB(25 + 3.5 * spec.heatRiseC)) }, [rig]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (lastFlash.current !== spec.flashKey && !reducedMotion()) flash.current = 1; lastFlash.current = spec.flashKey }, [spec.flashKey])
  const capEase = useRef<number | null>(null)

  useFrame((_, delta) => {
    const rm = reducedMotion(), t = rm ? 0 : labTime(), dtt = Math.min(delta, 0.1)
    const out = updateDrivetrain(dt, { t, dt: dtt, look: spec.look, focus: spec.focus, flash: flash.current, reduced: rm })
    flash.current = Math.max(0, flash.current - dtt * 1.4)
    const cur = out.cur, cyc = out.cycle
    // pack: the ring tick is the charge cap, the arc follows the state of charge through the loop, the colour is cell temperature
    capEase.current = capEase.current == null || rm ? cur.capPct : capEase.current + (cur.capPct - capEase.current) * (1 - Math.exp(-dtt * 3))
    const capF = capEase.current / 100
    const soc = capF - 0.32 * (0.5 - 0.5 * Math.cos(((t % 20) / 20) * Math.PI * 2)) + 0.03 * cyc.braking * cur.regen
    rig.U.socMax.value = capF; rig.U.soc.value = Math.min(capF, Math.max(0.12, soc)); rig.U.time.value = t
    const tempC = 25 + 3.5 * spec.heatRiseC * (0.25 + 0.75 * cur.shimmer)
    const rgb = tempRGB(tempC); target.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255)
    easePaint(rig, target, rm ? 1 : 1 - Math.exp(-dtt * 4))
    // with `dim`, the roof and underfloor modules fade so the drivetrain shows through; the rear module stays solid
    updateMods(rig, { explode: 0, selected: dim ? 'rear' : null, hovered: null, isolate: dim, scanX: null, scanOffsetX: 0, pulse: flash.current * flash.current * (spec.focus === 'pack' ? 1 : 0.2), thick: 1, dim: 1 })
    updateShimmer(rig.shimmer, { t, strength: 0.85 * cur.shimmer, visible: true })
    spin.current += dtt * cyc.speed * 6; road.current += dtt * cyc.speed * 5
    rig.wheels.forEach((w) => { w.rotation.z = -spin.current })
    rig.lane.group.position.x = road.current % rig.lane.step
  })

  const isB = spec.parts
  return (
    <group position={[0, 0, spec.offsetZ]}>
      <Platform active={isB} />
      <primitive object={rig.group} />
      <Html position={[-3.6, 3.95, 0]} center className="lbl3d bus" zIndexRange={[5, 0]}>{spec.label}</Html>
      {labels && isB && PARTS.map((p) => <Tag key={p.id} id={p.id} active={activePart === p.id || spec.focus === p.id} onPart={onPart} />)}
    </group>
  )
}

/** A thin plate under each bus, so the two stages read as places and not as floating models. */
function Platform({ active }: { active: boolean }) {
  const geo = useMemo(() => new THREE.BoxGeometry(15.5, 0.06, 5.4), [])
  const edges = useMemo(() => new THREE.EdgesGeometry(geo), [geo])
  const top = useMemo(() => new THREE.MeshStandardMaterial({ color: 0x101013, roughness: 0.55, metalness: 0.5 }), [])
  const edge = useMemo(() => new THREE.LineBasicMaterial({ color: active ? 0xfacc15 : 0x52525b, transparent: true, opacity: active ? 0.7 : 0.5 }), [active])
  useEffect(() => () => { geo.dispose(); edges.dispose(); top.dispose(); edge.dispose() }, [geo, edges, top, edge])
  return <group position={[0, -0.04, 0]}><mesh geometry={geo} material={top} /><lineSegments geometry={edges} material={edge} /></group>
}

function LabCamera({ cam, insetLeft }: { cam: LabCam; insetLeft: number }) {
  const controls = useRef<ElementRef<typeof OrbitControls>>(null)
  const camera = useThree((s) => s.camera), size = useThree((s) => s.size)
  const aspect = size.width / Math.max(1, size.height)
  const shift = useRef(insetLeft / 2)
  const goal = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null)
  useEffect(() => {
    const target = new THREE.Vector3(...cam.target), k = Math.min(1.8, Math.max(1, 1.5 / aspect))
    goal.current = { pos: new THREE.Vector3(...cam.pos).sub(target).multiplyScalar(k).add(target), target }
    if (reducedMotion() && controls.current) { camera.position.copy(goal.current.pos); controls.current.target.copy(goal.current.target); controls.current.update(); goal.current = null }
  }, [cam, camera, aspect])
  useFrame((_, dt) => {
    const want = insetLeft / 2, pc = camera as THREE.PerspectiveCamera
    shift.current = reducedMotion() ? want : shift.current + (want - shift.current) * (1 - Math.exp(-dt * 7))
    if (Math.abs(shift.current - want) < 0.4) shift.current = want
    if (shift.current === 0) { if (pc.view?.enabled) pc.clearViewOffset() } else pc.setViewOffset(size.width, size.height, -shift.current, 0, size.width, size.height)
    const g = goal.current, ct = controls.current
    if (!g || !ct) return
    const k = 1 - Math.exp(-dt * 3.2)
    camera.position.lerp(g.pos, k); ct.target.lerp(g.target, k); ct.update()
    if (camera.position.distanceTo(g.pos) < 0.04) goal.current = null
  })
  return <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.08} minDistance={2.5} maxDistance={50} maxPolarAngle={Math.PI * 0.52} onStart={() => { goal.current = null }} />
}

type Props = { buses: LabBusSpec[]; cam: LabCam; insetLeft: number; shell: number; dim: boolean; labels: boolean; onPart: (id: PartId) => void; activePart: PartId | null; ariaLabel: string }

function Stage({ buses, cam, insetLeft, shell, dim, labels, onPart, activePart, ariaLabel }: Props) {
  const [lowPower, setLowPower] = useState(false)
  const post = !lowPower
  return (
    <Canvas flat dpr={lowPower ? 1 : [1, 1.5]} camera={{ position: OVERVIEW.pos, fov: 36, near: 0.1, far: 140 }} gl={{ antialias: !post, alpha: false, powerPreference: 'high-performance' }} role="img" aria-label={ariaLabel}>
      <color attach="background" args={['#09090b']} />
      <PerformanceMonitor onDecline={() => setLowPower(true)} />
      <ambientLight intensity={0.55} />
      <hemisphereLight args={['#c9d4ff', '#1a1305', 0.4]} />
      <directionalLight position={[6, 10, 8]} intensity={1.5} />
      <directionalLight position={[-8, 6, 10]} intensity={0.5} color="#a5b4fc" />
      <pointLight position={[-8, 4, -6]} intensity={30} color="#FACC15" distance={30} />
      <pointLight position={[3, 1.2, 6]} intensity={14} color="#FACC15" distance={12} />
      <Floor />
      {buses.map((b) => <LabBus key={b.key} spec={b} shell={shell} dim={dim} labels={labels} onPart={onPart} activePart={activePart} />)}
      <LabCamera cam={cam} insetLeft={insetLeft} />
      {post && (
        <EffectComposer multisampling={2}>
          <Bloom intensity={0.85} luminanceThreshold={0.85} luminanceSmoothing={0.25} mipmapBlur radius={0.7} />
          <Vignette eskil={false} offset={0.25} darkness={0.55} />
        </EffectComposer>
      )}
    </Canvas>
  )
}

/** The plain card shown when WebGL is missing: the same facts, no drawing. */
function Fallback({ buses }: { buses: LabBusSpec[] }) {
  return (
    <div className="v-fallback glass" role="status">
      <b>3D view is not available here</b>
      <p>Your browser could not start WebGL, so the drawing of the powertrain is switched off. Every number and every change is still listed in the panels.</p>
      {buses.map((b) => <div className="row" key={b.key}><span>{b.label}</span></div>)}
    </div>
  )
}

export function LabViewer(props: Props) {
  if (!hasWebGL()) return <Fallback buses={props.buses} />
  return (
    <StageBoundary fallback={<Fallback buses={props.buses} />}>
      <Suspense fallback={<div className="skel full" role="status" aria-busy="true" aria-label="Loading 3D view" />}><Stage {...props} /></Suspense>
    </StageBoundary>
  )
}
