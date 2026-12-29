import { Bar, BarChart, CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from 'recharts'
import type { ChartPoint, ChartSeries } from '@renderer/components/settings/usage/chartSeries'
import {
  AXIS_TICK,
  AxisTick,
  axisTicks,
  CHART_HEIGHT,
  CHART_MARGIN,
  ChartFrame,
  ChartTooltip,
} from '@renderer/components/settings/usage/UsageChartParts'

interface TrendLineProps {
  points: Array<{ date: string; total: number | null }>
  label: string
  formatDate: (date: string) => string
  formatValue: (value: number) => string
}

/** One quiet line for an overview figure: no axes, the shared tooltip carries the numbers. */
export function TrendLine({ points, label, formatDate, formatValue }: TrendLineProps) {
  return (
    <ChartFrame>
      {(width) => (
        <LineChart width={width} height={48} data={points} margin={{ top: 4, right: 2, bottom: 4, left: 2 }}>
          <Tooltip
            isAnimationActive={false}
            cursor={{ stroke: 'var(--border-default)' }}
            content={<ChartTooltip series={[]} labelFor={String} totalLabel={label} formatDate={formatDate} formatValue={formatValue} />}
            allowEscapeViewBox={{ x: false, y: true }}
          />
          <Line dataKey="total" type="monotone" stroke="var(--chart-series-1)" strokeWidth={1.5} dot={false} connectNulls isAnimationActive={false} />
        </LineChart>
      )}
    </ChartFrame>
  )
}

interface StackedChartProps {
  points: ChartPoint[]
  series: ChartSeries[]
  labelFor: (key: string) => string
  totalLabel: string
  formatDate: (date: string) => string
  formatValue: (value: number) => string
  formatAxis: (value: number) => string
  allowDecimals: boolean
}

export function StackedChart({
  points,
  series,
  labelFor,
  totalLabel,
  formatDate,
  formatValue,
  formatAxis,
  allowDecimals,
}: StackedChartProps) {
  return (
    <ChartFrame>
      {(width) => (
        <BarChart width={width} height={CHART_HEIGHT} data={points} margin={CHART_MARGIN} barCategoryGap="28%" maxBarSize={48}>
          <CartesianGrid vertical={false} stroke="var(--border-subtle)" />
          <XAxis
            dataKey="date"
            ticks={axisTicks(points.map((point) => point.date))}
            interval={0}
            tickFormatter={formatDate}
            tick={AxisTick}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            tickCount={4}
            tickFormatter={formatAxis}
            tick={AXIS_TICK}
            axisLine={false}
            tickLine={false}
            width={56}
            allowDecimals={allowDecimals}
          />
          <Tooltip
            isAnimationActive={false}
            cursor={{ fill: 'var(--bg-hover)' }}
            content={
              <ChartTooltip
                series={series}
                labelFor={labelFor}
                totalLabel={totalLabel}
                formatDate={formatDate}
                formatValue={formatValue}
              />
            }
          />
          {series.map((entry, index) => (
            <Bar
              key={entry.key}
              dataKey={(point: ChartPoint) => point.values[entry.key] ?? 0}
              name={entry.key}
              stackId="usage"
              fill={entry.color}
              radius={index === series.length - 1 ? [4, 4, 0, 0] : 0}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      )}
    </ChartFrame>
  )
}
