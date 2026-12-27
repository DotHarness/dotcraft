import { expect, it, vi } from 'vitest'
import { connectModelService } from '../modelServiceConnection'
import type { AppSettings } from '../settings'

it('passes the credential through standard input, never as an argument', async () => {
  const run = vi.fn().mockResolvedValue({
    kind: 'success',
    connection: { id: 'team', displayName: '', endpoint: 'https://models.example', state: 'connected' },
    providers: []
  })
  await connectModelService({} as AppSettings, {
    id: 'team', displayName: '', endpoint: 'https://models.example', token: 'caller-test'
  }, run)

  const [args, stdin] = run.mock.calls[0]
  expect(args.join(' ')).not.toContain('caller-test')
  expect(JSON.parse(stdin)).toMatchObject({ id: 'team', token: 'caller-test', replace: false })
})
