import { expect, it } from 'vitest'
import { resolveAddressInput } from '../../shared/viewer/browserAddress'

it.each([
  ['https://example.com/a b', 'https://example.com/a b'],
  ['about:blank', 'about:blank'],
  ['example.com/docs?q=1', 'https://example.com/docs?q=1'],
  ['example.com:8443', 'https://example.com:8443'],
  ['localhost:5173/app', 'http://localhost:5173/app'],
  ['192.168.1.20:3000', 'http://192.168.1.20:3000'],
  ['devbox:3000', 'http://devbox:3000'],
  ['[::1]:8080', 'http://[::1]:8080'],
  ['C:/work/index.html', 'C:/work/index.html']
])('opens %s as an address', (input, url) => {
  expect(resolveAddressInput(input)).toBe(url)
})

it.each(['electron cookies', 'weather', 'what is example.com', 'define:word', 'node.js', 'package.json', 'user@example.com'])('searches the web for %s', (input) => {
  const url = new URL(resolveAddressInput(input))
  expect(url.origin).toBe('https://www.google.com')
  expect(url.searchParams.get('q')).toBe(input)
})
