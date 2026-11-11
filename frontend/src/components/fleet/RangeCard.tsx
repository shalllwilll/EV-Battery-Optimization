import { useId, useMemo } from 'react'
import { yearLabel, type Series } from '../../lib/fleet/forecast'
import { RANGE_LABEL, RANGE_ORDER, SOON, type ClassRange, type RangeBand, type RangeFilter } from '../../lib/fleet/range'
import type { Row } from '../../lib/fleet/segments'
import type { Fleet } from '../../lib/fleet/types'
import { WithTable } from '../DataTable'
import { EvidenceBadge } from '../EvidenceBadge'
import { ClassRangeChart, ShortOverTime } from './RangeCharts'

export const RANGE_COLOR: Record<RangeBand, string> = { never: '#F87171', now: '#F87171', within_12: '#FB923C', y1_3: '#FACC15', y3_5: '#38BDF8', later: '#64748B', covered: '#34D399', unknown: '#E4E4E7' }
const km = (v: number) => `${Math.round(v)} km`

/** Does each bus still have enough range for the route it is given, and from when does it not? Range is a full charge: usable energy, times the model's health at the bus's age,
 *  over its energy use. The route is the class's km per day plus a 20 % reserve. The legend rows filter the roster. */
export function RangeCard({ fleet, rows, ranges, series, done, total, filter, onFilter }: { fleet: Fleet; rows: Row[]; ranges: Map<string, ClassRange>; series: Series | null; done: number; total: number; filter: RangeFilter | null; onFilter: (f: RangeFilter | null) => void }) {
  const id = useId()
  const withRange = rows.filter((r) => r.range)
  const counts = useMemo(() => { const m = new Map<RangeBand, number>(); for (const r of withRange) m.set(r.range!.band, (m.get(r.range!.band) ?? 0) + 1); return m }, [withRange])
  const per = useMemo(() => fleet.classes.map((c) => {
    const rs = rows.filter((r) => r.bus.classId === c.id && r.range)
    if (!rs.length) return null
    const cr = ranges.get(c.id)
    const soon = rs.filter((r) => SOON.includes(r.range!.band))
    const first = [...rs].filter((r) => r.range!.band !== 'covered' && r.range!.band !== 'unknown' && r.range!.months != null).sort((a, b) => a.range!.months! - b.range!.months!)[0]
    return { c, n: rs.length, cr, soon: soon.length, first, rs }
  }).filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => b.soon - a.soon || b.n - a.n), [fleet, rows, ranges])
  const nSoon = withRange.filter((r) => SOON.includes(r.range!.band)).length
  const never = counts.get('never') ?? 0
  const firstAll = per.map((x) => x.first).filter(Boolean).sort((a, b) => a!.range!.months! - b!.range!.months!)[0]
  const when = (months: number | null) => (months == null ? '' : months <= 0 ? 'now' : yearLabel(series, months))
  const headline = withRange.length === 0 ? null
    : nSoon === 0 ? 'Every bus keeps enough range for its route for at least the next 3 years.'
    : `${nSoon} of ${withRange.length} buses will not cover their route within 3 years${firstAll && never < nSoon ? `; the earliest is ${firstAll.bus.id}, ${when(firstAll.range!.months)}` : ''}.${never > 0 ? ` ${never} of them are short even when new: that pack is too small for the route, so a longer-range pack or a shorter route is the lever.` : ''}`
  return (
    <section className="card c12" aria-labelledby={`${id}-h`} aria-busy={done < total}>
      <div className="hd"><div><h2 id={`${id}-h`}>Will each bus still cover its route?</h2><div className="sub">A full charge against the route’s km plus a 20 % reserve, as the pack ages.</div></div><EvidenceBadge level="derived" /></div>
      {done < total && <p className="tnote" role="status">{done} of {total} duty classes done.</p>}
      {headline && <p className="headline sm" aria-live="polite"><b>{headline}</b></p>}
      {withRange.length > 0 && (
        <>
          <div className="rg">
            <div>
              <h3 className="rg-h">Buses short of range, year by year</h3>
              <WithTable chart={<ShortOverTime rows={withRange} />} head={['Years from now', 'Buses short', 'Of buses with a known age']}
                rows={Array.from({ length: 11 }, (_, y) => [y === 0 ? 'Now' : y, withRange.filter((r) => r.range!.band !== 'unknown' && r.range!.band !== 'covered' && r.range!.months != null && r.range!.months <= y * 12).length, withRange.filter((r) => r.range!.band !== 'unknown').length])} />
            </div>
            <div>
              <h3 className="rg-h">Click to show these buses below</h3>
              <div className="hl" role="group" aria-label="Filter by when range falls short of the route">
                {RANGE_ORDER.filter((b) => counts.has(b)).map((b) => (
                  <button key={b} aria-pressed={filter === b} onClick={() => onFilter(filter === b ? null : b)}>
                    <i className={b === 'unknown' ? 'hatch' : undefined} style={b === 'unknown' ? undefined : { background: RANGE_COLOR[b] }} /><span>{RANGE_LABEL[b]}</span><b>{counts.get(b)}</b>
                  </button>
                ))}
              </div>
            </div>
          </div>
          <h3 className="rg-h" style={{ marginTop: 22 }}>By duty class: range against what the route needs</h3>
          <ul className="rm" aria-label="Range against the route, by duty class">
            {per.map(({ c, n, cr, soon, first, rs }) => cr && (
              <li key={c.id} className="rm-c">
                <div className="rm-t"><b>{c.name}</b>
                  <span className={`rm-b${soon ? ' bad' : ''}`}>{cr.never ? 'short even when new' : soon ? `${soon} of ${n} short within 3 years` : 'covered for 3+ years'}</span></div>
                <div className="rm-s">Route needs {km(cr.needKm)} · new pack {km(cr.newKm)}{!cr.never && first ? ` · first short: ${first.bus.id}, ${when(first.range!.months)}` : ''}</div>
                <ClassRangeChart cr={cr} rows={rs} />
              </li>
            ))}
          </ul>
          <ul className="legend" aria-label="How to read the class charts"><li><i style={{ background: '#FACC15' }} />median pack (a bus’s full-charge range at each age)</li><li><i className="dash" />1 pack in 10 ages faster</li><li><i style={{ background: '#F87171' }} />the route’s need</li><li>each dot is a bus, coloured by when it falls short</li></ul>
        </>
      )}
      <p className="note">The model’s median health decides “short”; one pack in ten is short sooner. The model has one range for every month: air conditioning and seasonal use are not in it. Not yet validated on buses.</p>
    </section>
  )
}
