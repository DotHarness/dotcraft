export const TOKEN_HUD_LOCALES = ['en', 'zh-Hans', 'ja', 'ko', 'es', 'fr', 'de'] as const

export type TokenHudLocale = (typeof TOKEN_HUD_LOCALES)[number]

export interface TokenHudStrings {
  readonly hudLabel: string
  readonly total: string
  readonly cache: string
  readonly latency: string
  readonly speedLabel: string
  readonly cacheLabel: string
  readonly latencyLabel: string
  readonly speedPending: string
  readonly speedFaster: string
  readonly speedSlower: string
  readonly toggleCommand: string
  readonly toggleDescription: string
  readonly shownToast: string
  readonly hiddenToast: string
  readonly threadUsageTitle: string
  readonly threadUsageEmpty: string
  readonly turnsUnit: string
  readonly unknownModel: string
  readonly followedChatsTrigger: string
  readonly followedChatsTitle: string
  readonly shareOfTotal: string
  readonly loadingUsage: string
  readonly followedUsageError: string
  readonly untitledChat: string
  readonly moreChats: string
  readonly viewAllUsage: string
  readonly statusRunning: string
  readonly statusNotRunning: string
}

const CATALOG: Record<TokenHudLocale, TokenHudStrings> = {
  en: {
    hudLabel: 'Token HUD',
    total: 'total',
    cache: 'cache',
    latency: 'TTFT',
    speedLabel: 'Generation speed',
    cacheLabel: 'Cache hit rate in this chat',
    latencyLabel: 'Time to first token',
    speedPending: 'Generation speed is being measured',
    speedFaster: 'faster',
    speedSlower: 'slower',
    toggleCommand: 'Toggle Token HUD',
    toggleDescription: 'Shows or hides the performance readout.',
    shownToast: 'Token HUD is on.',
    hiddenToast: 'Token HUD is off.',
    threadUsageTitle: 'Usage in this chat',
    threadUsageEmpty: 'No usage in this chat yet.',
    turnsUnit: 'turns',
    unknownModel: 'Unknown model',
    followedChatsTrigger: 'chats',
    followedChatsTitle: 'Followed chats',
    shareOfTotal: 'share of {tokens}',
    loadingUsage: 'Loading usage…',
    followedUsageError: 'Couldn’t load followed chat usage.',
    untitledChat: 'Untitled chat',
    moreChats: '+{count} more chats',
    viewAllUsage: 'See all usage',
    statusRunning: 'Running',
    statusNotRunning: 'Not running'
  },
  'zh-Hans': {
    hudLabel: 'Token 状态条',
    total: '累计',
    cache: '缓存',
    latency: '首 token',
    speedLabel: '生成速度',
    cacheLabel: '本线程缓存命中率',
    latencyLabel: '首 token 延迟',
    speedPending: '正在测量生成速度',
    speedFaster: '变快',
    speedSlower: '变慢',
    toggleCommand: '切换 Token 状态条',
    toggleDescription: '显示或隐藏性能读数。',
    shownToast: 'Token 状态条已开启。',
    hiddenToast: 'Token 状态条已关闭。',
    threadUsageTitle: '本线程用量',
    threadUsageEmpty: '本线程还没有用量。',
    turnsUnit: '回合',
    unknownModel: '未知模型',
    followedChatsTrigger: '个对话',
    followedChatsTitle: '跟进的对话',
    shareOfTotal: '占 {tokens}',
    loadingUsage: '正在加载用量…',
    followedUsageError: '无法加载跟进对话的用量。',
    untitledChat: '未命名对话',
    moreChats: '其余 {count} 个对话',
    viewAllUsage: '查看全部用量',
    statusRunning: '运行中',
    statusNotRunning: '未运行'
  },
  ja: {
    hudLabel: 'トークン HUD',
    total: '合計',
    cache: 'キャッシュ',
    latency: 'TTFT',
    speedLabel: '生成速度',
    cacheLabel: 'このチャットのキャッシュヒット率',
    latencyLabel: '最初のトークンまでの時間',
    speedPending: '生成速度を測定中',
    speedFaster: '速くなりました',
    speedSlower: '遅くなりました',
    toggleCommand: 'トークン HUD を切り替え',
    toggleDescription: 'パフォーマンス表示を切り替えます。',
    shownToast: 'トークン HUD をオンにしました。',
    hiddenToast: 'トークン HUD をオフにしました。',
    threadUsageTitle: 'このチャットの使用量',
    threadUsageEmpty: 'このチャットにはまだ使用量がありません。',
    turnsUnit: 'ターン',
    unknownModel: '不明なモデル',
    followedChatsTrigger: '件のチャット',
    followedChatsTitle: 'フォロー中のチャット',
    shareOfTotal: '{tokens} 中の割合',
    loadingUsage: '使用量を読み込み中…',
    followedUsageError: 'フォロー中のチャットの使用量を読み込めませんでした。',
    untitledChat: '無題のチャット',
    moreChats: '他 {count} 件のチャット',
    viewAllUsage: 'すべての使用量を表示',
    statusRunning: '実行中',
    statusNotRunning: '停止中'
  },
  ko: {
    hudLabel: '토큰 HUD',
    total: '누적',
    cache: '캐시',
    latency: 'TTFT',
    speedLabel: '생성 속도',
    cacheLabel: '이 채팅의 캐시 적중률',
    latencyLabel: '첫 토큰까지 걸린 시간',
    speedPending: '생성 속도를 측정하는 중',
    speedFaster: '빨라짐',
    speedSlower: '느려짐',
    toggleCommand: '토큰 HUD 전환',
    toggleDescription: '성능 표시를 켜거나 끕니다.',
    shownToast: '토큰 HUD를 켰습니다.',
    hiddenToast: '토큰 HUD를 껐습니다.',
    threadUsageTitle: '이 채팅의 사용량',
    threadUsageEmpty: '이 채팅에는 아직 사용량이 없습니다.',
    turnsUnit: '턴',
    unknownModel: '알 수 없는 모델',
    followedChatsTrigger: '개 채팅',
    followedChatsTitle: '팔로우 중인 채팅',
    shareOfTotal: '{tokens} 중 비율',
    loadingUsage: '사용량 불러오는 중…',
    followedUsageError: '팔로우 중인 채팅의 사용량을 불러오지 못했습니다.',
    untitledChat: '제목 없는 채팅',
    moreChats: '외 {count}개 채팅',
    viewAllUsage: '전체 사용량 보기',
    statusRunning: '실행 중',
    statusNotRunning: '실행 중 아님'
  },
  es: {
    hudLabel: 'HUD de tokens',
    total: 'total',
    cache: 'caché',
    latency: 'TTFT',
    speedLabel: 'Velocidad de generación',
    cacheLabel: 'Tasa de aciertos de caché de este chat',
    latencyLabel: 'Tiempo hasta el primer token',
    speedPending: 'Midiendo la velocidad de generación',
    speedFaster: 'más rápida',
    speedSlower: 'más lenta',
    toggleCommand: 'Mostrar u ocultar el HUD de tokens',
    toggleDescription: 'Muestra u oculta el indicador de rendimiento.',
    shownToast: 'HUD de tokens activado.',
    hiddenToast: 'HUD de tokens desactivado.',
    threadUsageTitle: 'Uso en este chat',
    threadUsageEmpty: 'Este chat aún no tiene uso.',
    turnsUnit: 'turnos',
    unknownModel: 'Modelo desconocido',
    followedChatsTrigger: 'chats',
    followedChatsTitle: 'Chats seguidos',
    shareOfTotal: 'parte de {tokens}',
    loadingUsage: 'Cargando uso…',
    followedUsageError: 'No se pudo cargar el uso de los chats seguidos.',
    untitledChat: 'Chat sin título',
    moreChats: '+{count} chats más',
    viewAllUsage: 'Ver todo el uso',
    statusRunning: 'En ejecución',
    statusNotRunning: 'Sin ejecución'
  },
  fr: {
    hudLabel: 'HUD des jetons',
    total: 'total',
    cache: 'cache',
    latency: 'TTFT',
    speedLabel: 'Vitesse de génération',
    cacheLabel: 'Taux de réussite du cache dans cette discussion',
    latencyLabel: 'Temps jusqu’au premier jeton',
    speedPending: 'Mesure de la vitesse de génération',
    speedFaster: 'plus rapide',
    speedSlower: 'plus lente',
    toggleCommand: 'Afficher ou masquer le HUD des jetons',
    toggleDescription: 'Affiche ou masque le relevé de performances.',
    shownToast: 'HUD des jetons activé.',
    hiddenToast: 'HUD des jetons désactivé.',
    threadUsageTitle: 'Consommation dans cette discussion',
    threadUsageEmpty: 'Aucune consommation dans cette discussion pour l’instant.',
    turnsUnit: 'tours',
    unknownModel: 'Modèle inconnu',
    followedChatsTrigger: 'discussions',
    followedChatsTitle: 'Discussions suivies',
    shareOfTotal: 'part sur {tokens}',
    loadingUsage: 'Chargement de la consommation…',
    followedUsageError: 'Impossible de charger la consommation des discussions suivies.',
    untitledChat: 'Discussion sans titre',
    moreChats: '+{count} autres discussions',
    viewAllUsage: 'Voir toute la consommation',
    statusRunning: 'En cours',
    statusNotRunning: 'Inactive'
  },
  de: {
    hudLabel: 'Token-HUD',
    total: 'gesamt',
    cache: 'Cache',
    latency: 'TTFT',
    speedLabel: 'Generierungstempo',
    cacheLabel: 'Cache-Trefferquote in diesem Chat',
    latencyLabel: 'Zeit bis zum ersten Token',
    speedPending: 'Generierungstempo wird gemessen',
    speedFaster: 'schneller',
    speedSlower: 'langsamer',
    toggleCommand: 'Token-HUD ein- oder ausblenden',
    toggleDescription: 'Blendet die Leistungsanzeige ein oder aus.',
    shownToast: 'Token-HUD ist an.',
    hiddenToast: 'Token-HUD ist aus.',
    threadUsageTitle: 'Verbrauch in diesem Chat',
    threadUsageEmpty: 'In diesem Chat gibt es noch keinen Verbrauch.',
    turnsUnit: 'Runden',
    unknownModel: 'Unbekanntes Modell',
    followedChatsTrigger: 'Chats',
    followedChatsTitle: 'Verfolgte Chats',
    shareOfTotal: 'Anteil an {tokens}',
    loadingUsage: 'Verbrauch wird geladen…',
    followedUsageError: 'Verbrauch der verfolgten Chats konnte nicht geladen werden.',
    untitledChat: 'Unbenannter Chat',
    moreChats: '+{count} weitere Chats',
    viewAllUsage: 'Gesamten Verbrauch anzeigen',
    statusRunning: 'Läuft',
    statusNotRunning: 'Läuft nicht'
  }
}

export function stringsFor(locale: string): TokenHudStrings {
  const exact = CATALOG[locale as TokenHudLocale]
  if (exact !== undefined) return exact
  const base = locale.split('-')[0]
  const match = TOKEN_HUD_LOCALES.find((candidate) => candidate.split('-')[0] === base)
  return match !== undefined ? CATALOG[match] : CATALOG.en
}

export function translationsOf(key: keyof TokenHudStrings): Record<string, string> {
  return Object.fromEntries(TOKEN_HUD_LOCALES.map((locale) => [locale, CATALOG[locale][key]]))
}
