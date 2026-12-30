import { useCallback, useEffect, useId, useRef, useState, type JSX } from 'react'
import { Check, CircleCheck, Copy, Monitor, RefreshCw, Smartphone } from 'lucide-react'

import { Button } from '../../../ui/Button'
import { ModalHeader } from '../../../ui/ModalHeader'
import { Skeleton } from '../../../ui/Skeleton'
import { useT } from '../../../../contexts/LocaleContext'
import { useMobileStore } from '../../../../stores/mobileStore'
import { pairingSecondsLeft } from '../../../../../shared/mobile'
import { PairingQrCode } from './PairingQrCode'
import { PhonesDialog, PhonesDialogFailure } from './PhonesDialog'
import { failureReason, formatCountdown, isPhonePlatform } from './phonesFormat'

function useSecondTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active])
  return now
}

export function AddPhoneDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const t = useT()
  const pairing = useMobileStore((state) => state.pairing)
  const startPairing = useMobileStore((state) => state.startPairing)
  const closePairing = useMobileStore((state) => state.closePairing)
  const allowPairing = useMobileStore((state) => state.allowPairing)
  const denyPairing = useMobileStore((state) => state.denyPairing)
  const titleId = useId()
  const minted = useRef(false)
  const [copiedPairingId, setCopiedPairingId] = useState<string | null>(null)

  const now = useSecondTick(pairing.step === 'code')
  const secondsLeft = pairing.step === 'code' ? pairingSecondsLeft(pairing.pairing, now) : 0
  const counting = pairing.step === 'code' && secondsLeft > 0
  const expired = pairing.step === 'code' && !counting
  const creating = pairing.step === 'creating' || pairing.step === 'idle'

  const close = useCallback(() => {
    closePairing()
    onClose()
  }, [closePairing, onClose])

  useEffect(() => {
    if (minted.current) return
    minted.current = true
    void startPairing()
  }, [startPairing])

  const restart = (): void => void startPairing()

  function copyLink(pairingId: string, link: string): void {
    void navigator.clipboard?.writeText(link).catch(() => undefined)
    setCopiedPairingId(pairingId)
  }

  let body: JSX.Element
  if (pairing.step === 'error') {
    body = (
      <PhonesDialogFailure
        title={t('settings.phones.pair.error')}
        reason={failureReason(t, pairing.failure, 'settings.phones.hubNoAnswer')}
      />
    )
  } else if (pairing.step === 'request') {
    body = (
      <div className="dc-add-phone__request" role="status">
        {isPhonePlatform(pairing.platform) ? (
          <Smartphone size={32} strokeWidth={1.7} aria-hidden />
        ) : (
          <Monitor size={32} strokeWidth={1.7} aria-hidden />
        )}
        <strong>{t('settings.phones.pair.requestTitle', { name: pairing.displayName })}</strong>
        <span>{t('settings.phones.pair.requestDescription')}</span>
      </div>
    )
  } else if (pairing.step === 'paired') {
    body = (
      <div className="dc-add-phone__paired" role="status">
        <CircleCheck size={32} strokeWidth={1.7} aria-hidden />
        <strong>{t('settings.phones.pair.pairedTitle', { name: pairing.displayName })}</strong>
        <span>{t('settings.phones.pair.pairedDescription')}</span>
      </div>
    )
  } else {
    body = (
      <div className="dc-add-phone__body">
        {pairing.step === 'code' ? (
          <PairingQrCode payload={pairing.pairing.qrPayload} expired={expired} />
        ) : (
          <div
            className="dc-add-phone__qr"
            role="status"
            aria-busy="true"
            aria-label={t('settings.phones.pair.creatingLabel')}
          >
            <Skeleton width={184} height={184} radius={8} />
          </div>
        )}
        {pairing.step === 'code' && !expired && (
          <Button
            variant="secondary"
            iconLeft={
              copiedPairingId === pairing.pairing.pairingId ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />
            }
            onClick={() => copyLink(pairing.pairing.pairingId, pairing.pairing.qrPayload)}
          >
            {t(copiedPairingId === pairing.pairing.pairingId ? 'settings.phones.pair.linkCopied' : 'settings.phones.pair.copyLink')}
          </Button>
        )}
        <p className="dc-add-phone__note">{t('settings.phones.pair.note')}</p>
        <p className="dc-add-phone__status" role={counting ? 'timer' : 'status'}>
          {creating
            ? t('settings.phones.pair.creating')
            : expired
              ? t('settings.phones.pair.expired')
              : t('settings.phones.pair.expiresIn', { time: formatCountdown(secondsLeft) })}
        </p>
      </div>
    )
  }

  let footer: JSX.Element
  if (pairing.step === 'paired') {
    footer = (
      <Button variant="primary" onClick={close}>
        {t('settings.phones.pair.done')}
      </Button>
    )
  } else if (pairing.step === 'request') {
    footer = (
      <>
        <Button variant="secondary" disabled={pairing.allowing} onClick={() => void denyPairing()}>
          {t('settings.phones.pair.decline')}
        </Button>
        <Button variant="primary" loading={pairing.allowing} onClick={() => void allowPairing()}>
          {t('settings.phones.pair.allow')}
        </Button>
      </>
    )
  } else if (expired || pairing.step === 'error') {
    footer = (
      <>
        <Button variant="secondary" onClick={close}>
          {t('common.cancel')}
        </Button>
        <Button variant="primary" onClick={restart}>
          {pairing.step === 'error' ? t('settings.phones.retry') : t('settings.phones.pair.newCode')}
        </Button>
      </>
    )
  } else {
    footer = (
      <>
        <Button variant="secondary" onClick={close}>
          {t('common.cancel')}
        </Button>
        <Button
          variant="secondary"
          iconLeft={<RefreshCw size={15} aria-hidden />}
          loading={creating}
          onClick={restart}
        >
          {t('settings.phones.pair.refresh')}
        </Button>
      </>
    )
  }

  return (
    <PhonesDialog
      titleId={titleId}
      onClose={close}
      header={(
        <ModalHeader
          icon={<Monitor size={18} aria-hidden />}
          title={t('settings.phones.pair.title')}
          titleId={titleId}
          onClose={close}
          closeLabel={t('common.close')}
        />
      )}
      footer={footer}
    >
      {body}
    </PhonesDialog>
  )
}
