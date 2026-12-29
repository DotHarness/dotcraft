export function formatShare(value: number, total: number): string {
  const percent = total > 0 ? (value / total) * 100 : 0
  return percent > 0 && percent < 1 ? '<1%' : `${Math.round(percent)}%`
}
