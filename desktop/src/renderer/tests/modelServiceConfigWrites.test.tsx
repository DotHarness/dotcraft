import { beforeEach, expect, it, vi } from 'vitest'
import { removeModelService, saveModelService } from '../components/settings/modelServiceConfigWrites'
import { readModelServiceInfo } from '../utils/modelServiceInfo'
import { installDesktopApiMock } from './desktopApiMock'
import { testWorkspaceScope } from './workspaceResourceFixtures'

const ENDPOINT = 'https://models.example:8443/model-service'
const DRAFT = { endpoint: ENDPOINT, token: 'caller-test', displayName: '' }
let stored: Record<string, unknown> | null
let status: string

const listResult = () => ({
  providers: [],
  ...(stored ? { modelService: { id: stored.Id, displayName: stored.DisplayName, endpoint: stored.Endpoint, status } } : {})
})

beforeEach(() => {
  stored = null
  status = 'connected'
  const send = vi.fn(async (_key: string, method: string, params: unknown) => {
    if (method === 'provider/list') return listResult()
    const [{ value, mergeStrategy }] = (params as { edits: Array<{ value: Record<string, unknown> | null; mergeStrategy: string }> }).edits
    stored = value && mergeStrategy === 'upsert' ? { ...stored, ...value } : value
    return {}
  })
  installDesktopApiMock({ appServer: { sendConnectionRequest: send as never } })
})

it('keeps a new connection only when the service accepts it', async () => {
  for (const refused of ['unauthorized', 'unavailable'] as const) {
    status = refused
    expect(await saveModelService(testWorkspaceScope, null, DRAFT)).toBe(refused)
    expect(stored).toBeNull()
  }
  status = 'connected'
  expect(await saveModelService(testWorkspaceScope, null, DRAFT)).toBe('connected')
  expect(stored).toEqual({ Id: 'models-example-8443-model-service', Endpoint: ENDPOINT, Token: 'caller-test' })
})

it('keeps an edit and its saved credential even while the service does not answer', async () => {
  await saveModelService(testWorkspaceScope, null, DRAFT)
  status = 'unavailable'
  const saved = readModelServiceInfo(listResult())
  expect(await saveModelService(testWorkspaceScope, saved, { ...DRAFT, token: null, displayName: 'Team' })).toBe('unavailable')
  expect(stored).toMatchObject({ Id: 'models-example-8443-model-service', DisplayName: 'Team', Token: 'caller-test' })

  stored = { ...stored, Endpoint: 'https://other.example', Token: 'caller-other' }
  await saveModelService(testWorkspaceScope, saved, { ...DRAFT, token: null, displayName: 'Renamed' })
  expect(stored).toMatchObject({ Endpoint: 'https://other.example', Token: 'caller-other' })

  await removeModelService(testWorkspaceScope)
  expect(stored).toBeNull()
})
