import type { Subsystem } from './powertrain'

/** Where each part sits on a 12 m bus (bus-local metres), for cameras and labels. Pure data, so the page can use it without loading the 3D code. */
export const ANCHORS: Record<Subsystem, [number, number, number]> = {
  motor: [2.2, 0.58, 0], inverter: [3.55, 1.1, 0], regen: [2.2, 0.9, 0.95], brakes: [2.2, 0.52, 1.0],
  pack: [-1.5, 0.75, 0], cooling: [6.0, 1.9, 0], charger: [-4.55, 1.05, 1.33], controller: [0, 4.5, 0],
}
export const BUS_Z = 3.1   // Bus B sits at +BUS_Z, Bus A at -BUS_Z

export type LabCam = { pos: [number, number, number]; target: [number, number, number]; nonce: number }
type Cam = Omit<LabCam, 'nonce'>
export const OVERVIEW: Cam = { pos: [3, 18, 22], target: [0, 0.6, 0.4] }
/** A camera that looks at one part of a bus: from the front-right, a little above. */
export function focusCam(sub: Subsystem, offsetZ: number, back = 7): Cam {
  const [x, y, z] = ANCHORS[sub]
  return { pos: [x - 3, y + 3.4 + (sub === 'controller' ? 1 : 0), z + offsetZ + back], target: [x, y, z + offsetZ] }
}

/** Ways of looking at the two buses. `shell` is how solid the body is drawn; `dim` fades the roof and underfloor battery modules so the drivetrain shows through. */
export type LabViewId = 'both' | 'top' | 'side' | 'drive' | 'motor' | 'battery' | 'software'
export type LabView = { id: LabViewId; label: string; hint: string; cam: Cam; shell: number; dim: boolean }
export const LAB_VIEWS: LabView[] = [
  { id: 'both', label: 'Both buses', hint: 'Stock bus behind, optimised bus in front', cam: OVERVIEW, shell: 0.3, dim: false },
  { id: 'drive', label: 'Drivetrain', hint: 'Body and roof batteries faded: motor, inverter, brakes and cables', cam: { pos: [-3.2, 8.4, BUS_Z + 11.5], target: [1.4, 0.8, BUS_Z] }, shell: 0.06, dim: true },
  { id: 'motor', label: 'Motor', hint: 'Close-up of the motor and inverter on the rear axle', cam: { pos: [-0.2, 6.0, BUS_Z + 5.0], target: [2.8, 0.7, BUS_Z] }, shell: 0.04, dim: true },
  { id: 'battery', label: 'Battery', hint: 'Battery modules coloured by temperature, with the charge cap marked', cam: { pos: [-1, 11, BUS_Z + 11.5], target: [0, 1.2, BUS_Z] }, shell: 0.12, dim: false },
  { id: 'software', label: 'Software', hint: 'The controller and its data links to every part', cam: focusCam('controller', BUS_Z, 8), shell: 0.12, dim: true },
  { id: 'side', label: 'Side', hint: 'The optimised bus from the side', cam: { pos: [0, 3.2, BUS_Z + 16], target: [0, 1.6, BUS_Z] }, shell: 0.3, dim: false },
  { id: 'top', label: 'Top', hint: 'Both buses from above', cam: { pos: [0.01, 27, 0.6], target: [0, 0, 0.4] }, shell: 0.3, dim: false },
]

/** The parts named in the scene and the Parts panel. */
export type PartId = 'motor' | 'inverter' | 'brakes' | 'pack' | 'cooling' | 'controller'
export const PARTS: { id: PartId; num: number; name: string; what: string; reads: string }[] = [
  { id: 'motor', num: 1, name: 'Electric motor', what: 'Turns electricity into torque to drive the wheels. When braking it runs backwards as a generator and sends energy back to the battery.', reads: 'Rotor spins with the bus; the copper coils glow in turn as the magnetic field rotates.' },
  { id: 'inverter', num: 2, name: 'Inverter', what: 'Converts the battery’s direct current into the three-phase current the motor needs. Its chips lose a little energy every time they switch.', reads: 'The glowing chip block. Brighter yellow means silicon carbide chips.' },
  { id: 'brakes', num: 3, name: 'Brake discs', what: 'Friction brakes. They only do the work the motor cannot, so more regeneration means cooler discs and slower pad wear.', reads: 'Orange glow means friction braking is wasting energy as heat.' },
  { id: 'pack', num: 4, name: 'Battery', what: 'Stores the energy. A lower charge cap and cooler cells slow ageing, which is what sets battery life.', reads: 'Ring tick is the charge cap. Cell colour is temperature: orange hot, white cool.' },
  { id: 'cooling', num: 5, name: 'Cooling loop', what: 'Pump, pipes and radiator that carry heat away from the battery.', reads: 'Blue dots are coolant. A faster stream means better cooling.' },
  { id: 'controller', num: 6, name: 'Software controller', what: 'Battery management and drive controller. Holds the motor map, regeneration and charge limits, and the logic that links the parts.', reads: 'The glowing node. White lines to each part flash when new settings are sent.' },
]
/** Where each part's name tag floats (bus-local), in front of the bus so it reads from the main camera. */
export const LABEL_POS: Record<PartId, [number, number, number]> = {
  motor: [2.3, -0.35, 2.5], inverter: [3.7, 2.2, 1.9], brakes: [0.9, -0.05, 2.5], pack: [-2.6, -0.1, 2.5], cooling: [7.3, 1.9, 1.3], controller: [0, 5.7, 0],
}

/** One clock for the scene and the on-screen drive-cycle readout, so they never drift apart. */
const T0 = typeof performance !== 'undefined' ? performance.now() : 0
export const labTime = () => (performance.now() - T0) / 1000

/** One 20 second stop-and-go loop: accelerate, cruise, brake, stand. Both buses run the same loop so the only difference on screen is the change. */
export const CYCLE_S = 20
const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x))
export type CyclePhase = 'Accelerating' | 'Cruising' | 'Braking' | 'Stopped'
export function driveCycle(t: number): { speed: number; braking: number; power: number; phase: CyclePhase; u: number } {
  const u = ((t % CYCLE_S) + CYCLE_S) % CYCLE_S
  const sm = (a: number, b: number, x: number) => { const k = clamp((x - a) / (b - a)); return k * k * (3 - 2 * k) }
  const speed = u < 6 ? sm(0, 6, u) : u < 12 ? 1 - 0.1 * Math.sin(((u - 6) / 6) * Math.PI) : u < 16 ? 1 - sm(12, 16, u) : 0
  const braking = u >= 12 && u < 16 ? Math.sin(((u - 12) / 4) * Math.PI) : 0
  const power = u < 6 ? 0.55 + 0.45 * Math.sin((u / 6) * Math.PI) : u < 12 ? 0.35 : 0
  return { speed, braking, power, u, phase: u < 6 ? 'Accelerating' : u < 12 ? 'Cruising' : u < 16 ? 'Braking' : 'Stopped' }
}
