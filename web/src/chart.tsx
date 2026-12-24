import { useEffect, useRef, useState } from 'react'

export type Point = { t: number; v: number }
const nice = (lo: number, hi: number) => {
  const raw = (hi - lo) / 4 || 1, pow = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw)!
  const out = []; for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.999; v += step) out.push(Math.abs(v) < step / 1e6 ? 0 : v)
  return out
}
/** One line over time, with a dashed line for where it started. `steps` for values that change only at a sale. */
export function Chart({ points, format, base, baseName, label, steps, floor = -Infinity }: { points: Point[]; format: (v: number) => string; base: number; baseName: string; label: string; steps?: boolean; floor?: number }) {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(700), [at, setAt] = useState<number | null>(null)
  useEffect(() => { const o = new ResizeObserver(([e]) => setWidth(Math.max(260, e.contentRect.width))); o.observe(box.current!); return () => o.disconnect() }, [])
  if (points.length < 2) return <div ref={box} />
  const H = 260, L = 66, R = 14, T = 14, B = 30, vs = points.map((p) => p.v), all = nice(Math.min(base, ...vs), Math.max(base, ...vs)), ticks = all.filter((v) => v >= floor)
  const t0 = points[0].t, t1 = points.at(-1)!.t, lo = Math.max(all[0], floor), hi = ticks.at(-1)!
  const x = (t: number) => L + ((t - t0) / (t1 - t0 || 1)) * (width - L - R), y = (v: number) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B)
  const path = points.map((p, i) => (i === 0 ? `M${x(p.t)} ${y(p.v)}` : steps ? `H${x(p.t)}V${y(p.v)}` : `L${x(p.t)} ${y(p.v)}`)).join('')
  const day = (t: number, more = false) => new Date(t * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', ...(more && { hour: '2-digit', minute: '2-digit' }) })
  const count = Math.max(2, Math.min(6, Math.floor((width - L) / 110))), days = Array.from({ length: count }, (_, i) => t0 + ((t1 - t0) * i) / (count - 1))
  const near = (px: number) => { const t = t0 + ((px - L) / (width - L - R)) * (t1 - t0); let best = 0; points.forEach((p, i) => { if (Math.abs(p.t - t) < Math.abs(points[best].t - t)) best = i }); return best }
  const p = at === null ? null : points[Math.min(at, points.length - 1)], jump = Math.max(1, Math.round(points.length / 40))
  return <div className="chart" ref={box}>
    <svg width={width} height={H} role="img" tabIndex={0} aria-label={`${label}. From ${format(points[0].v)} on ${day(t0)} to ${format(points.at(-1)!.v)} on ${day(t1)}. Use the arrow keys to read values.`}
      onPointerMove={(e) => setAt(near(e.clientX - e.currentTarget.getBoundingClientRect().left))} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
      onKeyDown={(e) => { const d = e.key === 'ArrowRight' ? jump : e.key === 'ArrowLeft' ? -jump : 0; if (d) { e.preventDefault(); setAt(Math.max(0, Math.min(points.length - 1, (at ?? (d > 0 ? -d : points.length - 1 - d)) + d))) } }}>
      {ticks.map((v) => <g key={v}><line x1={L} x2={width - R} y1={y(v)} y2={y(v)} className="grid" /><text x={L - 10} y={y(v) + 4} textAnchor="end">{format(v)}</text></g>)}
      {days.map((t, i) => <text key={i} x={x(t)} y={H - 6} textAnchor={i === 0 ? 'start' : i === count - 1 ? 'end' : 'middle'}>{day(t)}</text>)}
      <line x1={L} x2={width - R} y1={y(base)} y2={y(base)} className="base" />
      <path d={path} className="line" />
      {p && <><line x1={x(p.t)} x2={x(p.t)} y1={T} y2={H - B} className="cross" /><circle cx={x(p.t)} cy={y(p.v)} r="5" className="dot" /></>}
    </svg>
    {p && <div className="tip" role="status" style={{ left: Math.max(0, Math.min(width - 170, x(p.t) - 85)) }}><b>{format(p.v)}</b><span>{day(p.t, true)}</span><span>{baseName}: {format(base)}</span></div>}
  </div>
}
