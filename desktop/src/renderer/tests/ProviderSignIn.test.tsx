import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ProviderAccountRow, ProviderSignInStep } from '../components/settings/providers/ProviderSignIn'
import { useProviderSignIn, type ProviderSignInOptions } from '../components/settings/providers/useProviderSignIn'
import { LocaleProvider } from '../contexts/LocaleContext'

function SignIn(options: ProviderSignInOptions): JSX.Element {
  const signIn = useProviderSignIn(options)
  return signIn.pending
    ? <ProviderSignInStep signIn={signIn} name="Sample Provider" mark={null} />
    : <ProviderAccountRow signIn={signIn} />
}

function mockAppServer(sendRequest: ReturnType<typeof vi.fn>): void {
  Object.defineProperty(window, 'api', {
    value: {
      appServer: {
        sendRequest,
        onNotification: vi.fn(() => () => undefined)
      },
      shell: {
        openExternal: vi.fn(() => Promise.resolve())
      }
    },
    configurable: true
  })
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('disables the action button while initial status is unknown and enables sign-out once authenticated', async () => {
  let resolveStatus!: (value: unknown) => void
  const sendRequest = vi.fn((method: string) => {
    if (method === 'provider/auth/status') return new Promise((resolve) => { resolveStatus = resolve })
    return Promise.resolve({})
  })
  mockAppServer(sendRequest)

  render(
    <LocaleProvider loadSettings={false}>
      <SignIn
        backendId={null}
        providerId="sample-provider"
        method="cli"
      />
    </LocaleProvider>
  )

  expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true)

  await act(async () => {
    resolveStatus({ isAuthenticated: true, displayName: 'CLI Account' })
  })

  await waitFor(() => {
    expect(screen.getByRole('button').hasAttribute('disabled')).toBe(false)
  })

  fireEvent.click(screen.getByRole('button'))
  await waitFor(() => {
    expect(sendRequest).toHaveBeenCalledWith('provider/auth/logout', { providerId: 'sample-provider' }, 30_000)
  })
})

it('keeps the action wired to sign-out when initialAuthenticated is true before status resolves', async () => {
  const sendRequest = vi.fn((method: string) => {
    if (method === 'provider/auth/status') return new Promise(() => undefined)
    return Promise.resolve({})
  })
  mockAppServer(sendRequest)

  render(
    <LocaleProvider loadSettings={false}>
      <SignIn
        backendId={null}
        providerId="sample-provider"
        initialAuthenticated={true}
        method="cli"
      />
    </LocaleProvider>
  )

  const button = screen.getByRole('button')
  expect(button.hasAttribute('disabled')).toBe(false)

  fireEvent.click(button)
  await waitFor(() => {
    expect(sendRequest).toHaveBeenCalledWith('provider/auth/logout', { providerId: 'sample-provider' }, 30_000)
  })
})

it.each([
  { backendId: 'antigravity', method: 'cli', autoOpens: false },
  { backendId: null, method: 'chatgptOAuth', autoOpens: true }
])('opens or offers the authorization URL for $method', async ({ backendId, method, autoOpens }) => {
  const url = 'https://example.test/authorize'
  const login = {
    loginId: 'login-1',
    providerId: 'sample-provider',
    revision: 1,
    status: 'running',
    event: { kind: 'auth_url', url }
  }
  mockAppServer(vi.fn(async (request: string) =>
    request === 'provider/auth/login' || request === 'provider/auth/state'
      ? login
      : { isAuthenticated: false }
  ))

  render(
    <LocaleProvider loadSettings={false}>
      <SignIn
        backendId={backendId}
        providerId="sample-provider"
        initialAuthenticated={false}
        method={method}
      />
    </LocaleProvider>
  )

  fireEvent.click(screen.getByRole('button'))
  const reopen = await screen.findByRole('button', { name: 'Open sign-in page' })
  const openExternal = window.api.shell.openExternal
  if (!autoOpens) {
    expect(openExternal).not.toHaveBeenCalled()
    fireEvent.click(reopen)
  }
  expect(openExternal).toHaveBeenCalledExactlyOnceWith(url)
})

const waiting = {
  loginId: 'login-1',
  providerId: 'created',
  revision: 1,
  status: 'waiting',
  event: { kind: 'auth_url', url: 'https://example.test/authorize' },
  promptId: 'prompt-1',
  prompt: { kind: 'manual_code', message: 'Paste the code' }
}

function renderNewSignIn(responses: Record<string, unknown>) {
  const sendRequest = vi.fn(async (method: string) => method in responses ? responses[method] : {})
  mockAppServer(sendRequest)
  const onSignInEnded = vi.fn()
  const onSignedIn = vi.fn()
  const view = render(
    <LocaleProvider loadSettings={false}>
      <SignIn
        backendId="sample"
        providerId={null}
        method="cli"
        prepare={async () => 'created'}
        onSignedIn={onSignedIn}
        onSignInEnded={onSignInEnded}
      />
    </LocaleProvider>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  return { ...view, sendRequest, onSignInEnded, onSignedIn }
}

it('answers a code prompt and keeps the provider once signed in', async () => {
  const responses: Record<string, unknown> = { 'provider/auth/login': waiting, 'provider/auth/state': waiting }
  const { sendRequest, onSignInEnded, onSignedIn, unmount } = renderNewSignIn(responses)
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'code-1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  await waitFor(() => expect(sendRequest).toHaveBeenCalledWith(
    'provider/auth/input', { loginId: 'login-1', promptId: 'prompt-1', value: 'code-1' }, 30_000
  ))
  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())

  const notify = vi.mocked(window.api.appServer.onNotification).mock.calls.at(-1)![0]
  act(() => notify({
    method: 'provider/auth/updated',
    params: { loginId: 'login-1', providerId: 'created', revision: 2, status: 'completed' }
  }))
  expect(onSignedIn).toHaveBeenCalledExactlyOnceWith('created')
  unmount()
  expect(onSignInEnded).not.toHaveBeenCalled()
})

it('cancels and reports the sign-in when the editor is left', async () => {
  const { sendRequest, onSignInEnded, unmount } = renderNewSignIn({
    'provider/auth/login': waiting, 'provider/auth/state': waiting
  })
  await screen.findByRole('textbox')
  unmount()
  await waitFor(() => expect(onSignInEnded).toHaveBeenCalledExactlyOnceWith('created'))
  expect(sendRequest).toHaveBeenCalledWith('provider/auth/cancel', { loginId: 'login-1' })
})
