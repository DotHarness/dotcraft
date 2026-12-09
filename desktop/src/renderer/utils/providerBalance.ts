const MIN_CENTS = 0.01

export function formatSpendAmount(amount: number, currency: string | undefined, locale: string): string {
  const code = currency?.trim() || 'USD'
  const format = (value: number): string => {
    try {
      return value.toLocaleString(locale, { style: 'currency', currency: code, minimumFractionDigits: 2, maximumFractionDigits: 2 })
    } catch {
      return `${value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${code}`
    }
  }
  if (amount > 0 && amount < MIN_CENTS) return `<${format(MIN_CENTS)}`
  if (amount < 0 && amount > -MIN_CENTS) return `>${format(-MIN_CENTS)}`
  return format(amount)
}

export function formatBalanceAmount(amount: string, currency: string, locale: string): string {
  const value = Number(amount)
  if (amount.trim() === '' || !Number.isFinite(value)) return `${amount} ${currency}`
  try {
    return value.toLocaleString(locale, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 })
  } catch {
    return `${value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`
  }
}
