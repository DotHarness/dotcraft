import type { BrowserPageSize } from '../../../../shared/viewer/browserFeedback'

export const RESPONSIVE_SIZE: BrowserPageSize = { width: 390, height: 844 }

export const DEVICE_PRESETS = [
  { name: '4K', width: 2560, height: 1440 },
  { name: 'Laptop L', width: 1440, height: 900 },
  { name: 'Laptop', width: 1024, height: 768 },
  { name: 'Surface Pro 7', width: 912, height: 1368 },
  { name: 'iPad Air', width: 820, height: 1180 },
  { name: 'iPad Mini', width: 768, height: 1024 },
  { name: 'Surface Duo', width: 540, height: 720 },
  { name: 'iPhone 15 Pro Max', width: 430, height: 932 },
  { name: 'Pixel 8', width: 412, height: 915 },
  { name: 'iPhone 15 Pro', width: 393, height: 852 },
  { name: 'Galaxy S24 Ultra', width: 384, height: 824 },
  { name: 'iPhone SE', width: 375, height: 667 }
] as const

export function matchingPreset({ width, height }: BrowserPageSize): string | null {
  const preset = DEVICE_PRESETS.find(device => device.width === width && device.height === height)
    ?? DEVICE_PRESETS.find(device => device.width === height && device.height === width)
  return preset?.name ?? null
}
