import { useEffect, useRef } from 'react'
import { AcceleratedPet } from '../../pet/gpu/AcceleratedPet'
import { AppearanceAvatar, AvatarOutfitProvider } from '@dotcraft/avatar/react'
import { usePetStore } from '../../pet/petStore'
import { CONDUCTOR_OUTFIT } from '../conductor/conductorOutfit'
import { FeatureGuideCapture } from './FeatureGuide'
import conductorDark1x from '../../assets/featureGuides/whats-new-conductor-dark@1x.webp'
import conductorDark125x from '../../assets/featureGuides/whats-new-conductor-dark@1.25x.webp'
import conductorDark15x from '../../assets/featureGuides/whats-new-conductor-dark@1.5x.webp'
import conductorDark2x from '../../assets/featureGuides/whats-new-conductor-dark@2x.webp'
import conductorLight1x from '../../assets/featureGuides/whats-new-conductor-light@1x.webp'
import conductorLight125x from '../../assets/featureGuides/whats-new-conductor-light@1.25x.webp'
import conductorLight15x from '../../assets/featureGuides/whats-new-conductor-light@1.5x.webp'
import conductorLight2x from '../../assets/featureGuides/whats-new-conductor-light@2x.webp'
import styles from './ConductorScene.module.css'

const CONDUCTOR_CAPTURE = { light: conductorLight1x, dark: conductorDark1x }
const CONDUCTOR_CAPTURE_SRCSET = {
  light: `${conductorLight1x} 1x, ${conductorLight125x} 1.25x, ${conductorLight15x} 1.5x, ${conductorLight2x} 2x`,
  dark: `${conductorDark1x} 1x, ${conductorDark125x} 1.25x, ${conductorDark15x} 1.5x, ${conductorDark2x} 2x`
}
// The mascot's conduct story holds its fermata here: baton raised, the clef above it.
const FERMATA_MS = 16480
// The Composer mascot's place in the capture, where the live mascot is mounted.
const COMPOSER_MASCOT = { left: 344, top: 357, size: 44 }

function ConductingMascot(): JSX.Element {
  const frame = useRef<HTMLDivElement>(null)
  const appearance = usePetStore((state) => state.appearance)
  useEffect(() => {
    let raf = 0
    let attempts = 0
    const freeze = (): void => {
      const story = frame.current?.getAnimations({ subtree: true }).filter((animation) => animation.id === 'dca-work-story') ?? []
      if (story.length === 0) {
        if (++attempts < 120) raf = requestAnimationFrame(freeze)
        return
      }
      for (const animation of story) {
        animation.currentTime = FERMATA_MS
        animation.pause()
      }
    }
    raf = requestAnimationFrame(freeze)
    return () => cancelAnimationFrame(raf)
  }, [])
  return (
    <div ref={frame} className={styles.mascot} style={{ left: COMPOSER_MASCOT.left, top: COMPOSER_MASCOT.top }} inert>
      <AvatarOutfitProvider {...CONDUCTOR_OUTFIT}>
        <AcceleratedPet independent palette={appearance.palette}>
          <AppearanceAvatar appearance={appearance} size={COMPOSER_MASCOT.size} state="working" expression="operator" motion="system" />
        </AcceleratedPet>
      </AvatarOutfitProvider>
    </div>
  )
}

export function ConductorScene(): JSX.Element {
  return (
    <div className={styles.scene}>
      <FeatureGuideCapture source={CONDUCTOR_CAPTURE} srcSet={CONDUCTOR_CAPTURE_SRCSET} style={{ left: 0, top: 0, width: '100%' }} />
      <div className={styles.stage}>
        <ConductingMascot />
      </div>
    </div>
  )
}
