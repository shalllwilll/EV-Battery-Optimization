import * as THREE from 'three'
import type { Outcome, Subsystem } from '../lib/powertrain'
import { ANCHORS, driveCycle } from '../lib/labCam'
import type { BusRig } from './bus'

export type Look = Outcome['look']
const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const VOLT = new THREE.Color(0xfacc15), REGEN = new THREE.Color(0x34d399), COOL = new THREE.Color(0x38bdf8), WARN = new THREE.Color(0xfb923c), LOSS = new THREE.Color(0xef4444), IDLE = new THREE.Color(0x27272a)

/** Which look value each subsystem owns. A subsystem that has not been changed yet shows the stock value. */
const OWNER: Record<keyof Look, Subsystem> = { motorGlow: 'motor', loss: 'inverter', chip: 'inverter', regen: 'regen', brakeHeat: 'brakes', coolant: 'cooling', shimmer: 'cooling', link: 'controller', capPct: 'pack' }
export type Applied = Partial<Record<Subsystem, number>>
export const blendLook = (base: Look, target: Look, applied: Applied): Look => {
  const o = { ...base } as Record<keyof Look, number>
  for (const k of Object.keys(base) as (keyof Look)[]) o[k] = lerp(base[k], target[k], clamp(applied[OWNER[k]] ?? 0))
  return o as Look
}

const NCOIL = 24

export function buildDrivetrain(rig: BusRig) {
  const k = rig.k
  const group = new THREE.Group(); group.name = 'drivetrain'
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x * k, y, z)
  const steel = (c: number, em = 0, ei = 0.6, o = 1) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.38, metalness: 0.75, emissive: em, emissiveIntensity: em ? ei : 0, transparent: o < 1, opacity: o, depthWrite: o >= 1 })
  const basic = (c: number | THREE.Color, o = 1) => new THREE.MeshBasicMaterial({ color: c, transparent: o < 1, opacity: o, toneMapped: false, depthWrite: o >= 1 })
  const anchor = Object.fromEntries((Object.keys(ANCHORS) as Subsystem[]).map((s) => [s, V(...ANCHORS[s])])) as Record<Subsystem, THREE.Vector3>

  // ---- electric motor: see-through housing, laminated stator with 24 copper coils, magnet rotor, shaft and e-axle gear housings ----
  const motor = new THREE.Group(); motor.position.copy(anchor.motor); motor.scale.setScalar(1.12)
  const housingM = steel(0x52525b, 0, 0, 0.18)
  const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.9, 40, 1, true), housingM); housing.rotation.x = Math.PI / 2; motor.add(housing)
  const finM = steel(0x71717a)
  for (let i = 0; i < 11; i++) { const f = new THREE.Mesh(new THREE.TorusGeometry(0.425, 0.014, 6, 40), finM); f.position.z = -0.4 + i * 0.08; motor.add(f) }
  ;[-0.47, 0.47].forEach((z) => { const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.42, 0.07, 40), steel(0x2f2f35)); bell.rotation.x = Math.PI / 2; bell.position.z = z; motor.add(bell) })
  // stator core: a ring of steel plates
  const ring = new THREE.Shape(); ring.absarc(0, 0, 0.35, 0, Math.PI * 2, false)
  const hole = new THREE.Path(); hole.absarc(0, 0, 0.25, 0, Math.PI * 2, true); ring.holes.push(hole)
  const core = new THREE.Mesh(new THREE.ExtrudeGeometry(ring, { depth: 0.6, bevelEnabled: false, curveSegments: 40 }), steel(0x3f3f46)); core.position.z = -0.3; motor.add(core)
  for (let i = 0; i < 7; i++) { const p = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.006, 4, 40), basic(0x1c1c20)); p.position.z = -0.27 + i * 0.09; motor.add(p) }
  // 24 copper coils, each with its own material so the rotating field can light them one after another
  const coilM: THREE.MeshStandardMaterial[] = []
  for (let i = 0; i < NCOIL; i++) {
    const a = (i / NCOIL) * Math.PI * 2, m = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.4, metalness: 0.8, emissive: 0xfb923c, emissiveIntensity: 0.1 })
    const c = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.09, 0.74), m); c.position.set(Math.cos(a) * 0.285, Math.sin(a) * 0.285, 0); c.rotation.z = a; motor.add(c); coilM.push(m)
  }
  ;[-0.39, 0.39].forEach((z) => { const w = new THREE.Mesh(new THREE.TorusGeometry(0.285, 0.04, 8, 48), new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.45, metalness: 0.7, emissive: 0xfb923c, emissiveIntensity: 0.12 })); w.position.z = z; motor.add(w) })
  // rotor: laminated core, eight magnets (north yellow, south grey), shaft
  const rotor = new THREE.Group()
  const rcore = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.62, 28), steel(0x27272a)); rcore.rotation.x = Math.PI / 2; rotor.add(rcore)
  const magN = steel(0xfacc15, 0xfacc15, 0.9), magS = steel(0x8e8e98, 0x3f3f46, 0.3)
  for (let i = 0; i < 8; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.055, 0.6), i % 2 ? magS : magN); const a = (i / 8) * Math.PI * 2; m.position.set(Math.cos(a) * 0.185, Math.sin(a) * 0.185, 0); m.rotation.z = a; rotor.add(m) }
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.5, 16), steel(0xa1a1aa)); shaft.rotation.x = Math.PI / 2; rotor.add(shaft)
  ;[-0.64, 0.64].forEach((z) => { const fl = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.04, 20), steel(0xa1a1aa)); fl.rotation.x = Math.PI / 2; fl.position.z = z; rotor.add(fl) })
  const mark = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.16, 0.04), basic(0xffffff)); mark.position.set(0, 0.09, 0.66); rotor.add(mark)   // lets you see the spin
  motor.add(rotor)
  const haloM = basic(VOLT, 0.7)
  const halo = [-0.6, 0.6].map((z) => { const h = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.016, 8, 56), haloM); h.position.z = z; motor.add(h); return h })
  // e-axle: gear housings at each end and half-shafts out to the wheels
  ;[-1, 1].forEach((s) => {
    const gb = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.3, 0.2, 28), steel(0x3a3a42)); gb.rotation.x = Math.PI / 2; gb.position.z = s * 0.62; motor.add(gb)
    const hs = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.3, 12), steel(0xa1a1aa)); hs.rotation.x = Math.PI / 2; hs.position.z = s * 0.86; motor.add(hs)
  })
  group.add(motor)

  // ---- inverter: finned case, capacitors, chip window on the front face, three phase cables down to the motor ----
  const inv = new THREE.Group(); inv.position.copy(anchor.inverter)
  inv.add(new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.36, 0.72), steel(0x1f1f24)))
  for (let i = 0; i < 9; i++) { const f = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.12, 0.7), steel(0x52525b)); f.position.set(-0.4 + i * 0.1, 0.24, 0); inv.add(f) }
  ;[-0.3, 0, 0.3].forEach((x) => { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.24, 18), steel(0x1d4ed8)); c.position.set(x, -0.3, 0.12); inv.add(c) })
  const win = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.26, 0.02), basic(0x0b0b0d)); win.position.set(0, 0.02, 0.37); inv.add(win)
  const chipM = new THREE.MeshBasicMaterial({ color: 0x7f1d1d, toneMapped: false }), chips: THREE.Mesh[] = []
  for (let i = 0; i < 6; i++) { const c = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.09, 0.03), chipM); c.position.set(-0.2 + (i % 3) * 0.2, i < 3 ? 0.07 : -0.04, 0.385); inv.add(c); chips.push(c) }
  group.add(inv)
  // three phase cables from the inverter's side face to the top of the motor
  ;([[-0.2, 0xfacc15], [0, 0xfb923c], [0.2, 0xe4e4e7]] as [number, number][]).forEach(([z, c]) => {
    const cur = new THREE.CatmullRomCurve3([anchor.inverter.clone().add(new THREE.Vector3(-0.5, -0.05, z)), anchor.inverter.clone().add(new THREE.Vector3(-0.85, 0.2, z * 1.2)), anchor.motor.clone().add(new THREE.Vector3(0.25, 0.62, z))])
    group.add(new THREE.Mesh(new THREE.TubeGeometry(cur, 20, 0.024, 6), basic(c)))
  })

  // ---- brake discs and calipers on all four wheels ----
  const discM: THREE.MeshBasicMaterial[] = []
  ;[-3.7 * k, 2.2 * k].forEach((x) => [-1, 1].forEach((s) => {
    const m = basic(IDLE.clone()); discM.push(m)
    const d = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.05, 32), m); d.rotation.x = Math.PI / 2; d.position.set(x, 0.52, s * 0.98); group.add(d)
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.09, 16), steel(0x71717a)); hub.rotation.x = Math.PI / 2; hub.position.set(x, 0.52, s * 0.98); group.add(hub)
    const c = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.22, 0.14), steel(0x6b7280, 0xef4444, 0.12)); c.position.set(x + 0.27, 0.62, s * 0.98); group.add(c)
  }))

  // ---- high-voltage cables ----
  const cables = [
    new THREE.CatmullRomCurve3([V(1.5, 0.62, 0), V(1.9, 0.95, 0.3), anchor.inverter.clone().add(new THREE.Vector3(-0.35, -0.15, 0.2))]),
    new THREE.CatmullRomCurve3([V(5.1, 1.4, 0), V(3.8, 1.5, 0.4), V(3.0, 1.55, 0.25), anchor.inverter.clone().add(new THREE.Vector3(0.35, -0.1, 0.2))]),
    new THREE.CatmullRomCurve3([V(-1.5, 0.62, 0), V(0, 0.42, 0.5), V(1.4, 0.55, 0.5), V(1.9, 1.2, 0.4), anchor.inverter.clone().add(new THREE.Vector3(-0.3, -0.18, 0.3))]),
  ]
  const cableM = basic(0x6b5410, 0.95)
  cables.forEach((c) => group.add(new THREE.Mesh(new THREE.TubeGeometry(c, 36, 0.038, 6), cableM)))

  // ---- coolant loop ----
  const radiator = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.9, 1.4), steel(0x16324d, 0x38bdf8, 0.1)); radiator.position.copy(anchor.cooling); group.add(radiator)
  for (let i = 0; i < 9; i++) { const f = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.02, 1.35), basic(0x38bdf8, 0.5)); f.position.set(anchor.cooling.x + 0.02, 1.52 + i * 0.1, 0); group.add(f) }
  const pipes = [
    new THREE.CatmullRomCurve3([V(1.5, 0.45, 0.85), V(3.4, 0.5, 0.95), V(5.3, 0.9, 0.7), V(5.9, 1.55, 0.5)]),
    new THREE.CatmullRomCurve3([V(5.9, 2.25, -0.5), V(5.3, 1.2, -0.8), V(3.4, 0.5, -0.9), V(1.5, 0.45, -0.85)]),
  ]
  pipes.forEach((c) => group.add(new THREE.Mesh(new THREE.TubeGeometry(c, 30, 0.04, 6), basic(0x1d4f73, 0.9))))
  const pump = new THREE.Group(); pump.position.set(0.6 * k, 0.45, 0.9)
  pump.add(new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.17, 22), steel(0x27272a)))
  const imp = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.04, 0.04), basic(COOL)); imp.position.y = 0.1; pump.add(imp); group.add(pump)

  // ---- controller node and data links ----
  const node = new THREE.Group(); node.position.copy(anchor.controller)
  const nodeMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, wireframe: true, transparent: true, opacity: 0.85, toneMapped: false })
  node.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.44, 1), nodeMat))
  const core2 = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 12), basic(VOLT)); node.add(core2)
  const flashRing = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.02, 8, 64), basic(0xffffff, 0)); flashRing.rotation.x = Math.PI / 2; node.add(flashRing)
  group.add(node)
  const linkTargets: Subsystem[] = ['motor', 'inverter', 'brakes', 'pack', 'cooling', 'charger']
  const links = linkTargets.map((s) => {
    const a = anchor.controller, b = anchor[s], mid = a.clone().lerp(b, 0.5); mid.y += 0.9
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b)
    const m = new THREE.LineBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.2, toneMapped: false })
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(32)), m))
    return { s, curve, m }
  })

  // ---- particles ----
  const particles = (n: number, size: number) => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
    const m = new THREE.PointsMaterial({ size, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false, toneMapped: false })
    const p = new THREE.Points(g, m); p.frustumCulled = false; group.add(p)
    return { g, m, n, pos: g.attributes.position.array as Float32Array, col: g.attributes.color.array as Float32Array }
  }
  const NC = 22, hv = particles(NC * cables.length, 0.17)
  const NP = 14, cool = particles(NP * pipes.length, 0.14)
  const NL = 5, data = particles(NL * links.length, 0.12)
  const NW = 36, wisp = particles(NW, 0.13)
  const wseed = Float32Array.from({ length: NW * 3 }, (_, i) => Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1)

  const focus = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.03, 8, 48), basic(0xffffff, 0)); focus.visible = false; group.add(focus)

  group.traverse((o) => { o.raycast = () => {} })
  rig.group.add(group)
  return { group, k, anchor, motor, rotor, coilM, housingM, haloM, halo, chips, chipM, discM, hv, cables, NC, cool, pipes, NP, pump, imp, radiator, node, core: core2, nodeMat, flashRing, links, NL, data, NW, wisp, wseed, focus, cur: { ...BASE_LOOK }, phase: 0, coolPhase: 0, spin: 0, flash: 0 }
}
export type Drivetrain = ReturnType<typeof buildDrivetrain>
const BASE_LOOK: Look = { motorGlow: 0, regen: 0, brakeHeat: 1, loss: 1, coolant: 0.3, link: 0.15, shimmer: 1, capPct: 100, chip: 0 }

export type DriveFrame = { t: number; dt: number; look: Look; focus: Subsystem | null; flash: number; reduced?: boolean }

/** Moves everything one frame. `look` is where the machine should be; each value eases toward it, so a change is seen happening, not just arriving. */
export function updateDrivetrain(d: Drivetrain, f: DriveFrame) {
  const ease = f.reduced ? 1 : 1 - Math.exp(-f.dt * 3.2), c = d.cur as Record<keyof Look, number>
  for (const key of Object.keys(f.look) as (keyof Look)[]) c[key] = lerp(c[key], f.look[key], ease)
  const t = f.reduced ? 0 : f.t, cy = driveCycle(f.reduced ? 5 : t)
  const drivingDir = cy.braking > 0.05 ? -1 : 1
  const act = clamp(cy.power + cy.braking * (0.4 + 0.6 * c.regen))
  d.phase += f.dt * (0.15 + 0.45 * act) * drivingDir
  d.coolPhase += f.dt * (0.1 + 0.5 * c.coolant)
  d.spin += f.dt * cy.speed * 14

  // motor: rotor spins with the loop; the copper coils light in turn as the field rotates (green while braking, when it generates); halo shows efficiency
  d.rotor.rotation.z = d.spin
  const field = cy.speed * 0.9 + 0.1
  for (let i = 0; i < d.coilM.length; i++) {
    const a = (i / d.coilM.length) * Math.PI * 2, on = Math.max(0, Math.cos(2 * (a - d.spin * 0.5)))
    d.coilM[i].emissiveIntensity = 0.08 + 1.5 * on * on * field * (0.6 + 0.4 * c.motorGlow)
    d.coilM[i].emissive.setHex(cy.braking > 0.05 ? 0x34d399 : 0xfb923c)
  }
  d.haloM.opacity = 0.1 + 0.75 * c.motorGlow; d.halo.forEach((h) => h.scale.setScalar(1 + 0.04 * Math.sin(t * 4) * c.motorGlow))
  // silicon carbide chips are brighter than silicon
  d.chipM.color.setRGB(lerp(0.5, 0.98, c.chip), lerp(0.11, 0.8, c.chip), lerp(0.11, 0.08, c.chip))
  d.chips.forEach((ch, i) => { ch.scale.y = 1 + 0.4 * c.chip * (0.5 + 0.5 * Math.sin(t * 6 + i)) })
  // brakes
  const heat = c.brakeHeat * cy.braking
  d.discM.forEach((m) => m.color.copy(IDLE).lerp(WARN, clamp(heat * 1.6)))
  // cables: yellow when the pack feeds the motor, green coming back when braking
  const wantCol = drivingDir > 0 ? VOLT : REGEN
  const show = drivingDir > 0 ? 1 : clamp(0.25 + 0.75 * c.regen)
  for (let ci = 0; ci < d.cables.length; ci++) for (let i = 0; i < d.NC; i++) {
    const n = ci * d.NC + i, u = ((d.phase + i / d.NC) % 1 + 1) % 1, on = i / d.NC < show && act > 0.04
    const p = d.cables[ci].getPoint(u)
    d.hv.pos[n * 3] = on ? p.x : 0; d.hv.pos[n * 3 + 1] = on ? p.y : -50; d.hv.pos[n * 3 + 2] = on ? p.z : 0
    d.hv.col[n * 3] = wantCol.r; d.hv.col[n * 3 + 1] = wantCol.g; d.hv.col[n * 3 + 2] = wantCol.b
  }
  d.hv.g.attributes.position.needsUpdate = true; d.hv.g.attributes.color.needsUpdate = true
  // coolant
  for (let pi = 0; pi < d.pipes.length; pi++) for (let i = 0; i < d.NP; i++) {
    const n = pi * d.NP + i, p = d.pipes[pi].getPoint(((d.coolPhase + i / d.NP) % 1 + 1) % 1)
    d.cool.pos[n * 3] = p.x; d.cool.pos[n * 3 + 1] = p.y; d.cool.pos[n * 3 + 2] = p.z
    d.cool.col[n * 3] = COOL.r; d.cool.col[n * 3 + 1] = COOL.g; d.cool.col[n * 3 + 2] = COOL.b
  }
  d.cool.g.attributes.position.needsUpdate = true; d.cool.g.attributes.color.needsUpdate = true
  d.pump.rotation.y = d.coolPhase * 18
  ;(d.radiator.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.05 + 0.5 * c.coolant
  // controller and links
  d.node.rotation.y = t * 0.5; d.core.scale.setScalar(1 + 0.15 * Math.sin(t * 3) * (0.3 + c.link))
  d.nodeMat.opacity = 0.45 + 0.5 * c.link
  d.flash = f.reduced ? 0 : Math.max(f.flash, d.flash - f.dt * 1.4)
  const fr = d.flashRing.material as THREE.MeshBasicMaterial
  fr.opacity = d.flash * 0.9; d.flashRing.scale.setScalar(1 + (1 - d.flash) * 1.6); d.flashRing.visible = d.flash > 0.02
  d.links.forEach((l, li) => {
    const hot = f.focus === l.s || (f.focus === 'regen' && l.s === 'inverter')
    l.m.opacity = hot ? 1 : 0.12 + 0.55 * c.link; l.m.color.set(hot ? 0xffffff : 0xfacc15)
    for (let i = 0; i < d.NL; i++) {
      const n = li * d.NL + i, p = l.curve.getPoint(((t * (0.15 + 0.5 * c.link) + i / d.NL + li * 0.13) % 1 + 1) % 1)
      d.data.pos[n * 3] = p.x; d.data.pos[n * 3 + 1] = p.y; d.data.pos[n * 3 + 2] = p.z
      const w = hot ? 1 : 0.6 + 0.4 * c.link
      d.data.col[n * 3] = w; d.data.col[n * 3 + 1] = hot ? 1 : 0.85 * w; d.data.col[n * 3 + 2] = hot ? 1 : 0.15
    }
  })
  d.data.g.attributes.position.needsUpdate = true; d.data.g.attributes.color.needsUpdate = true
  // loss wisps: red motes that rise from the motor and inverter, thinner the more efficient it runs
  const vis = Math.round(d.NW * clamp(c.loss * (0.35 + 0.65 * act)))
  for (let i = 0; i < d.NW; i++) {
    const u = (t * (0.3 + 0.2 * d.wseed[i * 3]) + d.wseed[i * 3 + 1]) % 1, on = i < vis
    d.wisp.pos[i * 3] = on ? d.anchor.motor.x + (d.wseed[i * 3 + 2] - 0.5) * 1.1 : 0
    d.wisp.pos[i * 3 + 1] = on ? 1.0 + u * 1.3 : -50
    d.wisp.pos[i * 3 + 2] = on ? (d.wseed[i * 3 + 1] - 0.5) * 0.8 : 0
    d.wisp.col[i * 3] = LOSS.r * (1 - u * 0.6); d.wisp.col[i * 3 + 1] = LOSS.g; d.wisp.col[i * 3 + 2] = LOSS.b
  }
  d.wisp.g.attributes.position.needsUpdate = true; d.wisp.g.attributes.color.needsUpdate = true
  // ring on the part being changed
  const fm = d.focus.material as THREE.MeshBasicMaterial
  d.focus.visible = !!f.focus
  if (f.focus) { d.focus.position.copy(d.anchor[f.focus]); d.focus.scale.setScalar(1 + 0.12 * Math.sin(t * 8)); d.focus.rotation.x = t; fm.opacity = 0.8; (fm.color as THREE.Color).set(0xffffff) }
  return { cycle: cy, cur: c as Look }
}
