import { expect, it } from 'vitest'
import { formatSpendAmount } from '../utils/providerBalance'

it('formats API-key spending to two decimals in the reported currency, defaulting to USD', () => {
  expect(formatSpendAmount(1.5, 'CNY', 'en-US')).toContain('CN¥')
  expect(formatSpendAmount(1.5, undefined, 'en-US')).toBe('$1.50')
  expect(formatSpendAmount(12.345, 'USD', 'en-US')).toBe('$12.35')
  expect(formatSpendAmount(9.994, 'USD', 'en-US')).toBe('$9.99')
  expect(formatSpendAmount(0.000125, 'USD', 'en-US')).toBe('<$0.01')
  expect(formatSpendAmount(-0.004, 'USD', 'en-US')).toBe('>-$0.01')
  expect(formatSpendAmount(-1.236, 'USD', 'en-US')).toBe('-$1.24')
  expect(formatSpendAmount(0, 'USD', 'en-US')).toBe('$0.00')
})
