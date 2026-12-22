import { CircleCheck, Crown, Feather, Glasses, Hand, LayoutGrid, Shirt, type LucideIcon } from 'lucide-react'
import type { Slot } from '@dotcraft/avatar'

export const PET_SLOT_ICONS: Record<Slot, LucideIcon> = {
  head: Crown,
  face: Glasses,
  hand: Hand,
  back: Feather,
  skin: Shirt
}

export const PET_FILTER_ICONS: Record<Slot | 'all' | 'wearing', LucideIcon> = {
  all: LayoutGrid,
  wearing: CircleCheck,
  ...PET_SLOT_ICONS
}
