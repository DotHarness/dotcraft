import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { ApprovalPolicy } from '../../core/threadConfig'
import { useI18n } from '../../i18n'
import { MenuRow, PopoverMenu } from '../Menu'
import { useTheme } from '../theme'
import { POLICY_ICON, POLICY_LABEL } from './ApprovalSheet'

const DOCK_PADDING = 6

export function AddMenu({
  visible,
  canAttachFiles,
  canPlan,
  planMode,
  approvalPolicy,
  onClose,
  onPhoto,
  onFile,
  onPlanMode,
  onApprovalPolicy,
}: {
  visible: boolean
  canAttachFiles: boolean
  canPlan: boolean
  planMode: boolean
  approvalPolicy: ApprovalPolicy | null
  onClose: () => void
  onPhoto: () => void
  onFile: () => void
  onPlanMode: (on: boolean) => void
  onApprovalPolicy: () => void
}) {
  const { t } = useI18n()
  const { colors } = useTheme()
  const insets = useSafeAreaInsets()
  return (
    <PopoverMenu visible={visible} label={t('composer.add')} anchor={{ bottom: insets.bottom + DOCK_PADDING }} onClose={onClose}>
      {canAttachFiles ? <MenuRow icon="image" label={t('composer.photo')} onPress={onPhoto} /> : null}
      {canAttachFiles ? <MenuRow icon="file" label={t('composer.file')} onPress={onFile} /> : null}
      {canPlan ? (
        <MenuRow icon="listChecks" label={t('composer.planMode')} checked={planMode} onPress={() => onPlanMode(!planMode)} />
      ) : null}
      {approvalPolicy ? (
        <MenuRow
          icon={POLICY_ICON[approvalPolicy]}
          iconColor={approvalPolicy === 'autoApprove' ? colors.warning : undefined}
          label={t('approval.policy')}
          value={t(POLICY_LABEL[approvalPolicy])}
          onPress={onApprovalPolicy}
        />
      ) : null}
    </PopoverMenu>
  )
}
