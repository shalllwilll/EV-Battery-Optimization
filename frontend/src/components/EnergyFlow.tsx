import { fmt } from '../lib/format'
import { SPLIT_KEYS, type Split } from '../lib/powertrain'

const COLOR: Record<(typeof SPLIT_KEYS)[number]['key'], string> = { wheels: '#FACC15', motor: '#EF4444', inverter: '#FB923C', gear: '#A78BFA', pack: '#F472B6', aux: '#71717A' }

/** "Where the energy goes": for each kilometre, how much of what leaves the battery moves the bus and how much is lost as heat, stock bus beside the optimised one. */
export function EnergyFlow({ stock, now, stockEta, nowEta, optimised }: { stock: Split; now: Split; stockEta: number; nowEta: number; optimised: boolean }) {
  const gross = (s: Split) => s.wheels + s.motor + s.inverter + s.gear + s.pack + s.aux
  const scale = Math.max(gross(stock), gross(now))
  const row = (label: string, s: Split, key: string) => (
    <div className="ef-row" key={key}>
      <div className="ef-lbl"><b>{label}</b><span>{fmt(gross(s), 2)} kWh drawn</span></div>
      <div className="ef-bar" role="img" aria-label={`${label}: ${SPLIT_KEYS.map((k) => `${k.label} ${fmt(s[k.key], 2)}`).join(', ')} kilowatt-hours per kilometre`}>
        {SPLIT_KEYS.map((k) => <i key={k.key} style={{ width: `${(s[k.key] / scale) * 100}%`, background: COLOR[k.key] }} />)}
      </div>
      <div className="ef-back"><i style={{ width: `${(s.regen / scale) * 100}%` }} /><span>{fmt(s.regen, 2)} kWh given back by braking · net <b>{fmt(gross(s) - s.regen, 2)}</b></span></div>
    </div>
  )
  return (
    <div className="ef">
      <p className="note" style={{ marginTop: 0 }}>Every kilometre, the battery gives up some energy. Only the yellow part moves the bus. The rest is lost as heat on the way. Braking gives some back.</p>
      {row('Bus A · stock', stock, 'a')}
      {row(optimised ? 'Bus B · optimised' : 'Bus B · stock', now, 'b')}
      <ul className="ef-key" aria-label="Where the energy goes">
        {SPLIT_KEYS.map((k) => {
          const d = now[k.key] - stock[k.key]
          return (
            <li key={k.key}>
              <i style={{ background: COLOR[k.key] }} />
              <span><b>{k.label}</b><small>{k.help}</small></span>
              <em>{fmt(stock[k.key], 2)}{optimised && Math.abs(d) >= 0.005 && <> → <strong className={d < 0 ? 'good' : ''}>{fmt(now[k.key], 2)}</strong></>}</em>
            </li>
          )
        })}
      </ul>
      <p className="ef-eff">Motor, inverter and gearbox together turn <b>{fmt(stockEta * 100, 1)} %</b> of battery power into wheel power{optimised && Math.abs(nowEta - stockEta) > 0.0005 ? <>, up to <b className="good">{fmt(nowEta * 100, 1)} %</b></> : ''}.</p>
      <p className="note">Figures are in kWh per km. Illustrative model: same chain and numbers as the stats strip, not measured on a bus.</p>
    </div>
  )
}
