import { useEffect, useMemo, useRef, useState, type JSX, type KeyboardEvent, type RefObject } from 'react'
import { Apple, Car, Clock, Flag, Hand, Lightbulb, PawPrint, Shapes, Smile, Volleyball, type LucideIcon } from 'lucide-react'
import { useLocale, useT } from '../../contexts/LocaleContext'
import {
  PROJECT_EMOJI_GROUPS,
  SUGGESTED_PROJECT_EMOJIS,
  emojiKey,
  loadProjectEmojis,
  readRecentProjectEmojis,
  searchProjectEmojis,
  type ProjectEmoji,
  type ProjectEmojiGroupId
} from './projectEmojiData'
import styles from './ProjectAppearancePicker.module.css'

const GRID_COLUMNS = 8
const LEADING_SECTION = 'leading'

const GROUP_ICONS: Record<ProjectEmojiGroupId, LucideIcon> = {
  smileys: Smile,
  people: Hand,
  nature: PawPrint,
  food: Apple,
  travel: Car,
  activities: Volleyball,
  objects: Lightbulb,
  symbols: Shapes,
  flags: Flag
}

interface EmojiSection {
  id: string
  heading: string
  emojis: ProjectEmoji[]
}

export function ProjectEmojiGrid({
  query,
  selected,
  onPick,
  firstMatchRef,
  onLeaveTop
}: {
  query: string
  selected: string | null
  onPick(emoji: string): void
  firstMatchRef: RefObject<string | null>
  onLeaveTop(): void
}): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const scrollRef = useRef<HTMLDivElement>(null)
  const [emojis, setEmojis] = useState<ProjectEmoji[] | 'loading' | 'error'>('loading')
  const [activeSection, setActiveSection] = useState<string>(LEADING_SECTION)
  const [recent] = useState(readRecentProjectEmojis)

  useEffect(() => {
    let cancelled = false
    setEmojis('loading')
    loadProjectEmojis(locale).then(
      (loadedEmojis) => { if (!cancelled) setEmojis(loadedEmojis) },
      () => { if (!cancelled) setEmojis('error') }
    )
    return () => { cancelled = true }
  }, [locale])

  const sections = useMemo((): EmojiSection[] => {
    if (!Array.isArray(emojis)) return []
    if (query.trim()) {
      return [{ id: 'results', heading: t('projectAppearance.emoji.results'), emojis: searchProjectEmojis(emojis, query, locale) }]
    }
    const byKey = new Map(emojis.map((entry) => [emojiKey(entry.emoji), entry]))
    const leadingSource = recent.length > 0 ? recent : SUGGESTED_PROJECT_EMOJIS
    const leading = leadingSource.flatMap((emoji) => byKey.get(emojiKey(emoji)) ?? []).slice(0, GRID_COLUMNS)
    return [
      {
        id: LEADING_SECTION,
        heading: t(recent.length > 0 ? 'projectAppearance.emoji.recent' : 'projectAppearance.emoji.suggested'),
        emojis: leading
      },
      ...PROJECT_EMOJI_GROUPS.map(({ group, id }) => ({
        id,
        heading: t(`projectAppearance.emoji.group.${id}`),
        emojis: emojis.filter((entry) => entry.group === group)
      }))
    ].filter((section) => section.emojis.length > 0)
  }, [emojis, locale, query, recent, t])

  firstMatchRef.current = query.trim() ? sections[0]?.emojis[0]?.emoji ?? null : null

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
    setActiveSection(LEADING_SECTION)
  }, [query])

  function onScroll(): void {
    const container = scrollRef.current
    if (!container) return
    let current = LEADING_SECTION
    for (const section of container.querySelectorAll<HTMLElement>('[data-emoji-section]')) {
      if (section.offsetTop - container.offsetTop <= container.scrollTop + 8) current = section.dataset.emojiSection ?? current
    }
    setActiveSection(current)
  }

  function jumpTo(sectionId: string): void {
    const container = scrollRef.current
    const section = container?.querySelector<HTMLElement>(`[data-emoji-section="${sectionId}"]`)
    if (!container || !section) return
    container.scrollTo({ top: section.offsetTop - container.offsetTop })
    setActiveSection(sectionId)
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const cells = Array.from(scrollRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])
    const index = cells.indexOf(document.activeElement as HTMLButtonElement)
    if (index < 0) return
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: GRID_COLUMNS, ArrowUp: -GRID_COLUMNS }[event.key]
    if (step === undefined) return
    event.preventDefault()
    if (event.key === 'ArrowUp' && index < GRID_COLUMNS) {
      onLeaveTop()
      return
    }
    cells[Math.max(0, Math.min(index + step, cells.length - 1))]?.focus()
  }

  const status = emojis === 'loading'
    ? t('projectAppearance.emoji.loading')
    : emojis === 'error'
      ? t('projectAppearance.emoji.loadFailed')
      : query.trim() && sections[0]?.emojis.length === 0
        ? t('projectAppearance.emoji.noMatches')
        : null
  const selectedKey = selected ? emojiKey(selected) : null

  return (
    <>
      {status ? (
        <div className={`${styles.empty} ${styles.emojiStatus}`} role={emojis === 'loading' ? 'status' : undefined}>{status}</div>
      ) : (
        <div
          ref={scrollRef}
          role="group"
          aria-label={t('projectAppearance.emoji.grid')}
          className={styles.emojiScroll}
          onScroll={onScroll}
          onKeyDown={onKeyDown}
          data-emoji-grid
        >
          {sections.map((section) => (
            <section key={section.id} data-emoji-section={section.id} aria-label={section.heading}>
              <div className={styles.sectionHeading}>{section.heading}</div>
              <div className={`${styles.grid} ${styles.emojiGrid}`}>
                {section.emojis.map((entry) => (
                  <button
                    key={entry.emoji}
                    type="button"
                    className={`${styles.cell} ${styles.emojiCell}`}
                    aria-label={entry.label}
                    aria-pressed={selectedKey === emojiKey(entry.emoji)}
                    onClick={() => onPick(entry.emoji)}
                  >
                    {entry.emoji}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
      {!query.trim() && (
        <div
          role="group"
          aria-label={t('projectAppearance.emoji.categories')}
          className={styles.footer}
          inert={!Array.isArray(emojis)}
        >
          {[
            { id: LEADING_SECTION, Icon: Clock, label: t(recent.length > 0 ? 'projectAppearance.emoji.recent' : 'projectAppearance.emoji.suggested') },
            ...PROJECT_EMOJI_GROUPS.map(({ id }) => ({ id, Icon: GROUP_ICONS[id], label: t(`projectAppearance.emoji.group.${id}`) }))
          ].map(({ id, Icon, label }) => (
            <button
              key={id}
              type="button"
              className={styles.category}
              aria-label={label}
              title={label}
              aria-current={activeSection === id ? 'true' : undefined}
              onClick={() => jumpTo(id)}
            >
              <Icon size={15} strokeWidth={1.8} aria-hidden />
            </button>
          ))}
        </div>
      )}
    </>
  )
}
