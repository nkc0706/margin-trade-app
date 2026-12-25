import type { PointerEvent } from 'react'
import { useEffect, useRef, useState } from 'react'
import { formatDate, formatMonth, formatShortDate, jstDate } from '../domain/dates.ts'
import { formatCount, formatYen } from '../domain/numbers.ts'
import type { EquityPoint, GroupStats } from '../domain/stats.ts'
import { Pnl } from './components.tsx'

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => entry && setWidth(Math.floor(entry.contentRect.width)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

/** 0円を必ず含む、1・2・5×10^n の切りのよい目盛り。範囲の外には作らない */
export function yenTicks(low: number, high: number, count: number): number[] {
  const min = Math.min(0, low)
  const max = Math.max(0, high)
  if (min === max) return [0]
  const raw = (max - min) / count
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const step = Math.max(1, [1, 2, 5, 10].find((n) => n * magnitude >= raw)! * magnitude)
  const ticks: number[] = []
  for (let i = Math.ceil(min / step); i <= Math.floor(max / step); i++) ticks.push(i * step || 0)
  return ticks
}

function useScale(values: number[], height: number, padding: { top: number; bottom: number }, tickCount: number) {
  const low = Math.min(0, ...values)
  const high = Math.max(0, ...values)
  const span = high - low || 1
  const inner = height - padding.top - padding.bottom
  return {
    ticks: tickCount === 0 ? [0] : yenTicks(low, high, tickCount),
    y: (value: number) => padding.top + inner * (1 - (value - low) / span),
  }
}

/** 累積実現損益の推移。横軸は決済した順 */
export function EquityChart({ points, compact = false }: { points: EquityPoint[]; compact?: boolean }) {
  const [ref, width] = useWidth()
  const [selected, setSelected] = useState<number | null>(null)
  const height = compact ? 96 : 230
  const padding = compact ? { top: 8, bottom: 8 } : { top: 18, bottom: 26 }
  // 先頭に「取引開始前の0円」を置き、最初の損益も線の変化として見せる
  const values = [0, ...points.map((p) => p.cumulative)]
  const { ticks, y } = useScale(values, height, padding, compact ? 0 : 4)

  const left = 2
  const right = Math.max(left + 1, width - 7)
  const x = (index: number) => left + ((right - left) * index) / Math.max(1, values.length - 1)
  const line = values.map((value, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(value).toFixed(1)}`).join('')
  const last = values.length - 1
  const active = selected ?? last
  const point = active > 0 ? points[active - 1] : undefined

  const select = (event: PointerEvent<SVGSVGElement>) => {
    const { left: origin } = event.currentTarget.getBoundingClientRect()
    const ratio = (event.clientX - origin - left) / (right - left)
    setSelected(Math.min(last, Math.max(1, Math.round(ratio * last))))
  }

  return (
    <div className="chart" ref={ref}>
      {!compact && point && (
        <div className="chart-readout">
          <div className="caption">
            {formatDate(jstDate(point.at))} {point.label} <Pnl value={point.pnl} />
          </div>
          <strong>
            {selected === null ? '現在の累計' : 'この時点の累計'} <Pnl value={point.cumulative} />
          </strong>
        </div>
      )}
      {width > 0 && (
        <svg
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`累積実現損益の推移。決済${points.length}回、現在${formatYen(values[last]!, { signed: true })}`}
          onPointerDown={compact ? undefined : select}
          onPointerMove={compact ? undefined : select}
          onPointerLeave={compact ? undefined : () => setSelected(null)}
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line className={tick === 0 ? 'chart-zero' : 'chart-grid'} x1={0} x2={width} y1={y(tick)} y2={y(tick)} />
              {!compact && (
                <text x={0} y={y(tick) - 4}>
                  {formatCount(tick)}
                </text>
              )}
            </g>
          ))}
          <path className="chart-area" d={`${line}L${x(last)},${y(0)}L${x(0)},${y(0)}Z`} />
          <path className="chart-line" d={line} />
          {selected !== null && <line className="chart-cursor" x1={x(selected)} x2={x(selected)} y1={padding.top} y2={height - padding.bottom} />}
          <circle className="chart-dot" cx={x(active)} cy={y(values[active]!)} r={5} />
          {!compact && points.length > 0 && (
            <>
              <text x={0} y={height - 6}>
                {formatShortDate(jstDate(points[0]!.at))}
              </text>
              {points.length > 1 && (
                <text x={width} y={height - 6} textAnchor="end">
                  {formatShortDate(jstDate(points.at(-1)!.at))}
                </text>
              )}
            </>
          )}
        </svg>
      )}
    </div>
  )
}

const MAX_MONTHS = 12

/** 月別の実現損益（直近12か月）。months は古い月が先頭 */
export function MonthlyChart({ months }: { months: GroupStats[] }) {
  const [ref, width] = useWidth()
  const [selected, setSelected] = useState<string | null>(null)
  const shown = months.slice(-MAX_MONTHS)
  const height = 170
  const padding = { top: 18, bottom: 26 }
  const { ticks, y } = useScale(shown.map((m) => m.realizedPnl), height, padding, 3)
  const slot = width / Math.max(shown.length, 4)
  const bar = Math.min(36, slot * 0.62)
  const active = shown.find((m) => m.key === selected) ?? shown.at(-1)

  return (
    <div className="chart" ref={ref}>
      {active && (
        <div className="chart-readout">
          <span className="caption">
            {formatMonth(active.key)}・決済済み{active.closed}件
          </span>
          <div>
            <strong>
              <Pnl value={active.realizedPnl} />
            </strong>
          </div>
        </div>
      )}
      {width > 0 && (
        <svg height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="月別の実現損益。数値は下の表と同じ">
          {ticks.map((tick) => (
            <g key={tick}>
              <line className={tick === 0 ? 'chart-zero' : 'chart-grid'} x1={0} x2={width} y1={y(tick)} y2={y(tick)} />
              <text x={0} y={y(tick) - 4}>
                {formatCount(tick)}
              </text>
            </g>
          ))}
          {shown.map((month, i) => {
            const center = slot * (i + 0.5)
            const top = Math.min(y(month.realizedPnl), y(0))
            const size = Math.max(month.realizedPnl === 0 ? 0 : 2, Math.abs(y(month.realizedPnl) - y(0)))
            return (
              <g key={month.key} onPointerDown={() => setSelected(month.key)}>
                <rect x={slot * i} y={0} width={slot} height={height} fill="transparent" />
                <rect className={month.realizedPnl >= 0 ? 'chart-bar-profit' : 'chart-bar-loss'} x={center - bar / 2} y={top} width={bar} height={size} rx={3} />
                <text x={center} y={height - 6} textAnchor="middle">
                  {Number(month.key.slice(5))}月
                </text>
              </g>
            )
          })}
        </svg>
      )}
    </div>
  )
}
