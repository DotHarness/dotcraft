import { useEffect, useRef, type JSX } from 'react'
import { validModelServiceAddress } from '../../../shared/modelService'
import { useT } from '../../contexts/LocaleContext'
import { SecretInput } from '../channels/FormShared'
import { Input } from '../ui/Input'
import { SetupField } from './SetupField'
import type { SetupModelService } from './useSetupModelService'

export function SetupModelServiceFields({ service }: { service: SetupModelService }): JSX.Element {
  const t = useT()
  const problemRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (service.problem) problemRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [service.problem])
  const addressInvalid = service.endpoint.trim() !== '' && !validModelServiceAddress(service.endpoint)
  return (
    <div className="workspace-setup__fields">
      <SetupField label={t('modelService.address')} error={addressInvalid ? t('setupWizard.validation.endpoint') : null}>
        <Input
          mono
          value={service.endpoint}
          invalid={addressInvalid}
          disabled={service.pending}
          placeholder="https://"
          onChange={(event) => service.update({ endpoint: event.target.value })}
        />
      </SetupField>
      <SetupField label={t('modelService.credential')}>
        <SecretInput
          mono
          ariaLabel={t('modelService.credential')}
          value={service.token}
          disabled={service.pending}
          onChange={(token) => service.update({ token })}
        />
      </SetupField>
      {service.problem && (
        <div ref={problemRef} className="workspace-setup__status" data-level="error" role="alert">{service.problem}</div>
      )}
    </div>
  )
}
