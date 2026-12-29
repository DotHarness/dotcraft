import { useEffect } from 'react'
import { useProfileStore } from '../../stores/profileStore'
import { UserAvatar } from './UserAvatar'

let identityRequest: Promise<void> | null = null

export function CurrentUserAvatar({ size }: { size: number }): JSX.Element {
  const identityLoaded = useProfileStore((s) => s.identityLoaded)
  const githubUsername = useProfileStore((s) => s.githubUsername)
  const githubProfile = useProfileStore((s) => s.githubProfile)

  useEffect(() => {
    if (identityLoaded || identityRequest) return
    identityRequest = useProfileStore
      .getState()
      .loadIdentity()
      .finally(() => {
        identityRequest = null
      })
  }, [identityLoaded])

  const name = githubProfile?.name ?? (githubUsername ? `@${githubUsername}` : '')
  return <UserAvatar name={name} avatarUrl={githubProfile?.avatarUrl ?? null} size={size} neutral />
}
