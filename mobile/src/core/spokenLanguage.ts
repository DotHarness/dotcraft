/** Skips English because an English interface says little about what the user speaks. */
export function spokenLanguage(display: string, system: string[]): string {
  return [display, ...system].find((tag) => !/^en\b/i.test(tag)) ?? display
}
