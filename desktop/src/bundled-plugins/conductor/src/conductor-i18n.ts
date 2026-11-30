import { useMemo } from 'react'
import type { DesktopLocalizedText } from '@dotcraft/plugin'
import { conductorHost } from './runtime'

const locales = ['en', 'zh-Hans', 'ja', 'ko', 'es', 'fr', 'de'] as const
type Locale = (typeof locales)[number]
type Row = readonly [string, string, string, string, string, string, string]

const rows = {
  conductor: ['Conductor', '指挥家', '指揮者', '지휘자', 'Director', 'Chef d’orchestre', 'Dirigent'],
  following: ['Following', '正在跟进', 'フォロー中', '팔로우 중', 'Siguiendo', 'Suivi', 'Verfolgt'],
  waitingOnYou: ['Waiting', '待处理', '待機中', '대기 중', 'Pendiente', 'En attente', 'Wartet'],
  introTitle: ['Meet your conductor', '认识你的指挥家', '指揮者に会いましょう', '지휘자를 만나 보세요', 'Conoce a tu director', 'Voici votre chef d’orchestre', 'Lerne deinen Dirigenten kennen'],
  introDescription: ['Hand out work across all of your projects from one conversation, and hear back when it is done.', '在一个对话里把工作分派到所有项目，完成后会回来告诉你。', 'ひとつの会話からすべてのプロジェクトに作業を任せ、終わったら報告を受け取れます。', '하나의 대화에서 모든 프로젝트에 작업을 맡기고, 끝나면 결과를 전해 받으세요.', 'Reparte trabajo en todos tus proyectos desde una conversación y recibe noticias cuando esté hecho.', 'Confiez du travail à tous vos projets depuis une seule conversation, et soyez informé une fois terminé.', 'Verteile Arbeit auf alle deine Projekte aus einem Gespräch und erfahre, wenn sie erledigt ist.'],
  guideTitle: ['Run all your projects from one chat', '在一个对话里推进所有项目', 'ひとつのチャットですべてのプロジェクトを進める', '하나의 채팅으로 모든 프로젝트 진행하기', 'Lleva todos tus proyectos desde un chat', 'Pilotez tous vos projets depuis une discussion', 'Alle Projekte aus einem Chat steuern'],
  guideAction: ['Meet the conductor', '认识指挥家', '指揮者に会う', '지휘자 만나기', 'Conoce al director', 'Découvrir le chef d’orchestre', 'Dirigent kennenlernen'],
  introContinue: ['Continue', '继续', '続ける', '계속', 'Continuar', 'Continuer', 'Weiter'],
  introNextGreeting: ['Next greeting', '下一句', '次のあいさつ', '다음 인사', 'Siguiente saludo', 'Message suivant', 'Nächster Gruß'],
  introGreetingHello: ['Hi there!', '你好！', 'こんにちは！', '안녕하세요!', '¡Hola!', 'Bonjour !', 'Hallo!'],
  introGreetingAsk: ['What should we get moving?', '先推进哪件事？', '何から進めましょう？', '무엇부터 진행할까요?', '¿Qué ponemos en marcha?', 'Que lançons-nous ?', 'Was bringen wir ins Rollen?'],
  introGreetingChat: ['I can start a chat in the right project', '我可以在对应的项目里开对话', '適切なプロジェクトでチャットを始められます', '알맞은 프로젝트에서 채팅을 시작할 수 있어요', 'Puedo abrir un chat en el proyecto adecuado', 'Je peux ouvrir une discussion dans le bon projet', 'Ich kann einen Chat im richtigen Projekt starten'],
  introGreetingReport: ['I can tell you what came back', '结果回来了我会告诉你', '戻ってきた結果をお知らせします', '돌아온 결과를 알려 드릴게요', 'Te cuento lo que vuelve', 'Je vous dis ce qui est revenu', 'Ich sage dir, was zurückkam'],
  conductorPause: ['Pause', '暂停', '一時停止', '일시정지', 'Pausar', 'Mettre en pause', 'Pausieren'],
  conductorResume: ['Resume', '恢复', '再開', '재개', 'Reanudar', 'Reprendre', 'Fortsetzen'],
  conductorPaused: ['Paused', '已暂停', '一時停止', '일시정지됨', 'En pausa', 'En pause', 'Pausiert'],
  conductorArchive: ['Archive', '归档', 'アーカイブ', '보관', 'Archivar', 'Archiver', 'Archivieren'],
  conductorArchiveConfirmTitle: ['Archive conductor?', '归档指挥家对话？', '指揮者をアーカイブしますか？', '지휘자 대화를 보관할까요?', '¿Archivar la conversación del director?', 'Archiver le chef d’orchestre ?', 'Dirigent archivieren?'],
  conductorArchiveConfirmMessage: ['This archives the conductor conversation and clears its tracked chat list. Chats it started stay intact, and opening the conductor again starts a fresh one.', '这将归档当前指挥家对话并清空其跟进列表。它启动的子对话会保留，下次打开指挥家时会以新的对话开始。', '指揮者の会話をアーカイブし、追跡中のチャット一覧をクリアします。指揮者が開始したチャットはそのまま残り、次に指揮者を開くと新しい会話が始まります。', '지휘자 대화를 보관하고 추적 중인 채팅 목록을 비웁니다. 지휘자가 시작한 채팅은 그대로 유지되며 다음에 지휘자를 열면 새 대화가 시작됩니다.', 'Se archivará la conversación del director y se vaciará su lista de chats seguidos. Los chats que inició se conservarán y al abrir el director de nuevo empezará una conversación nueva.', 'La conversation du chef d’orchestre sera archivée et sa liste de discussions suivies sera effacée. Les discussions lancées restent intactes et la prochaine ouverture du chef d’orchestre en démarrera une nouvelle.', 'Dadurch wird die Dirigent-Unterhaltung archiviert und ihre verfolgte Chatliste geleert. Gestartete Chats bleiben erhalten und beim nächsten Öffnen des Dirigenten startet eine neue Unterhaltung.'],
  conductorArchiveConfirmAction: ['Archive', '归档', 'アーカイブ', '보관', 'Archivar', 'Archiver', 'Archivieren'],
  conductorActionFailed: ['Could not update conductor: {error}', '无法更新指挥家状态：{error}', '指揮者を更新できませんでした: {error}', '지휘자 상태를 업데이트하지 못했습니다: {error}', 'No se pudo actualizar el director: {error}', 'Impossible de mettre à jour le chef d’orchestre : {error}', 'Dirigent konnte nicht aktualisiert werden: {error}'],
  cancel: ['Cancel', '取消', 'キャンセル', '취소', 'Cancelar', 'Annuler', 'Abbrechen'],
} as const satisfies Record<string, Row>

export type ConductorMessageKey = keyof typeof rows
export type ConductorTranslate = (key: ConductorMessageKey, values?: Record<string, string | number>) => string

export function translateConductor(
  locale: string,
  key: ConductorMessageKey,
  values?: Record<string, string | number>
): string {
  const index = Math.max(0, locales.indexOf(locale as Locale))
  const text: string = rows[key][index]
  return values ? text.replace(/\{(\w+)\}/g, (match, name: string) => name in values ? String(values[name]) : match) : text
}

export function conductorLocalizedText(key: ConductorMessageKey): DesktopLocalizedText {
  const row: Row = rows[key]
  return {
    default: row[0],
    translations: Object.fromEntries(locales.slice(1).map((locale, index) => [locale, row[index + 1]]))
  }
}

export function useConductorI18n(): { t: ConductorTranslate } {
  const locale = conductorHost().environment.locale
  return useMemo(() => ({ t: (key, values) => translateConductor(locale, key, values) }), [locale])
}
