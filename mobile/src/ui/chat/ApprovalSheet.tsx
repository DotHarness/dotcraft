import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import type { ApprovalPolicy } from '../../core/threadConfig'
import { useI18n } from '../../i18n'
import type { MessageId } from '../../i18n/messages/en'
import { Icon, type IconName } from '../icons'
import { PhoneButton, Txt } from '../parts'
import { SheetHeader, SheetLayer } from '../Sheet'
import { useTheme } from '../theme'
import { OptionRow, useApply } from './ComposerControls'

export const POLICY_ICON: Record<ApprovalPolicy, IconName> = { prompt: 'hand', autoApprove: 'triangleAlert' }
export const POLICY_LABEL: Record<ApprovalPolicy, MessageId> = { prompt: 'approval.prompt.label', autoApprove: 'approval.fullAccess.label' }

export function ApprovalSheet({
  visible,
  policy,
  onClose,
  onChange,
}: {
  visible: boolean
  policy: ApprovalPolicy
  onClose: () => void
  onChange: (policy: ApprovalPolicy) => Promise<void>
}) {
  const { t } = useI18n()
  const { colors } = useTheme()
  const [confirming, setConfirming] = useState(false)
  const { busy, failed, apply } = useApply(onChange)
  const close = () => {
    setConfirming(false)
    onClose()
  }
  const choose = async (next: ApprovalPolicy) => {
    if (next === policy) return close()
    if (next === 'autoApprove' && !confirming) return setConfirming(true)
    if (await apply(next)) close()
  }
  if (confirming) {
    return (
      <SheetLayer visible={visible} onClose={close} alert>
        <SheetHeader title={t('approval.fullAccess.warningTitle')} />
        <Txt tone="secondary">{t('approval.fullAccess.warningBody')}</Txt>
        {failed ? <Txt tone="error">{t('controls.failed')}</Txt> : null}
        <View style={styles.decision}>
          <PhoneButton variant="danger" loading={busy} onPress={() => void choose('autoApprove')}>
            {t('approval.fullAccess.warningConfirm')}
          </PhoneButton>
          <PhoneButton variant="ghost" onPress={() => setConfirming(false)}>
            {t('common.cancel')}
          </PhoneButton>
        </View>
      </SheetLayer>
    )
  }
  return (
    <SheetLayer visible={visible} onClose={close}>
      <SheetHeader title={t('approval.policy')} />
      {failed ? <Txt tone="error">{t('controls.failed')}</Txt> : null}
      <View accessibilityRole="radiogroup" style={styles.options}>
        {(['prompt', 'autoApprove'] as const).map((option) => (
          <OptionRow
            key={option}
            icon={<Icon name={POLICY_ICON[option]} size={18} color={colors.textSecondary} />}
            label={t(POLICY_LABEL[option])}
            description={t(option === 'prompt' ? 'approval.prompt.description' : 'approval.fullAccess.description')}
            selected={option === policy}
            disabled={busy}
            onPress={() => void choose(option)}
          />
        ))}
      </View>
    </SheetLayer>
  )
}

const styles = StyleSheet.create({
  options: { marginHorizontal: -8 },
  decision: { gap: 8, marginTop: 4 },
})
