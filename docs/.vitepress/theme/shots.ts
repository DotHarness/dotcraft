const raw = 'https://github.com/DotHarness/resources/raw/master/dotcraft/docs/'

export interface Shot { light: string; dark: string; width: number; height: number }

const sizes = {
  'home/story-ask': [573, 556],
  'home/story-fix': [768, 357],
  'home/story-remember': [669, 697],
  'changelog/async-question': [878, 700],
  'changelog/autofix-offer': [760, 307],
  'changelog/autofix-summary': [300, 536],
  'changelog/changes': [662, 528],
  'changelog/conductor': [1152, 744],
  'changelog/conductor-question': [1150, 620],
  'changelog/dictation': [816, 160],
  'changelog/floating-chat': [1152, 680],
  'changelog/gift': [400, 425],
  'changelog/gift-open': [400, 425],
  'changelog/interactive-reply': [824, 444],
  'changelog/journal-day': [669, 697],
  'changelog/journal-night': [669, 697],
  'changelog/persistent': [811, 204],
  'changelog/phone-approval': [390, 844],
  'changelog/phone-home': [390, 844],
  'changelog/phone-running': [390, 844],
  'changelog/preview-card': [670, 461],
  'changelog/satellite': [440, 202],
  'changelog/space-usage': [1012, 744],
  'changelog/spaces': [1012, 744],
  'changelog/themes': [952, 638],
  'changelog/wrap-up': [820, 387]
} satisfies Record<string, [number, number]>

export type ShotName = keyof typeof sizes

export function shot(name: ShotName): Shot {
  const [width, height] = sizes[name]
  return { light: `${raw}${name}-light.webp`, dark: `${raw}${name}-dark.webp`, width, height }
}
