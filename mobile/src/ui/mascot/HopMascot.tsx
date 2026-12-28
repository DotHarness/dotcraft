import { antennaNeckPath, BODY_PATH, BODY_SHELL_PATH, DEFAULT_MASCOT_PALETTE, VISOR_PATH } from '@dotcraft/avatar'
import { useId } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { useAnimatedProps, useAnimatedStyle, type SharedValue } from 'react-native-reanimated'
import Svg, { Circle, Defs, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg'
import { placed } from '../svgMatrix'

export const HOP_MASCOT_SIZE = 56
export const HOP_LOOP_MS = 1100

const RIG = 1024
const MARGIN = 192
const CANVAS = (HOP_MASCOT_SIZE * (RIG + 2 * MARGIN)) / RIG
const NECK = antennaNeckPath(337)
const SHOULDER_Y = 514
const LEFT = { x: 233, side: 1 }
const RIGHT = { x: 791, side: -1 }
const GRIP_ANGLE = 140
const HOP = 8
const GROUND = 0.3
const SPARKS = [-1, 1, 0]
const SPARK_SIZE = 4
const LIGHT = '#f6b500'

export interface HopPose {
  /** Above zero flattens the mascot, below zero stretches it. */
  squash: SharedValue<number>
  grip: SharedValue<number>
  beat: SharedValue<number>
  busy: SharedValue<number>
}

const AnimatedGroup = Animated.createAnimatedComponent(G)
const AnimatedCircle = Animated.createAnimatedComponent(Circle)
const AnimatedPath = Animated.createAnimatedComponent(Path)

function hopAt(beat: number): { side: number; press: number; air: number } {
  'worklet'
  const half = (beat * 2) % 1
  const side = beat < 0.5 ? -1 : 1
  if (half < GROUND) return { side, press: Math.sin((Math.PI * half) / GROUND), air: 0 }
  return { side, press: 0, air: Math.sin((Math.PI * (half - GROUND)) / (1 - GROUND)) }
}

function armMatrix(angle: number, x: number, side: number): number[] {
  'worklet'
  const raised = Math.min(1, Math.abs(angle) / 90)
  const turn = (side * angle * Math.PI) / 180
  const scale = 1 - 0.2 * raised
  const a = Math.cos(turn)
  const b = Math.sin(turn)
  const c = -b * scale
  const d = a * scale
  return [a, b, c, d, x + side * 48 * raised - a * x - c * SHOULDER_Y, SHOULDER_Y + 88 * raised - b * x - d * SHOULDER_Y]
}

function useArm({ grip, beat, busy }: HopPose, still: boolean, { x, side }: typeof LEFT) {
  return useAnimatedProps(() => {
    const hop = hopAt(beat.get())
    const swing = still ? 0 : busy.get() * hop.air * (hop.side === side ? 35 : 120)
    return placed(armMatrix(Math.min(GRIP_ANGLE, grip.get() * GRIP_ANGLE + swing), x, side))
  })
}

function Spark({ pose, index }: { pose: HopPose; index: number }) {
  const { beat, busy } = pose
  const side = SPARKS[index]
  const style = useAnimatedStyle(() => {
    const life = (beat.get() + index / SPARKS.length) % 1
    return {
      opacity: busy.get() * Math.sin(Math.PI * life),
      transform: [{ translateX: side * (5 + 6 * life) }, { translateY: -13 * life }, { rotate: '45deg' }, { scale: 0.6 + 0.4 * life }],
    }
  })
  return <Animated.View style={[styles.spark, style]} />
}

/** The brand mascot drawn natively from the shared rig, so its pose can follow a finger. */
export function HopMascot({ pose, still }: { pose: HopPose; still: boolean }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const body = `hop-body-${id}`
  const mark = `hop-mark-${id}`
  const { squash, grip, beat, busy } = pose
  const palette = DEFAULT_MASCOT_PALETTE

  const figure = useAnimatedStyle(() => {
    const hop = hopAt(beat.get())
    const live = still ? 0 : busy.get()
    const flat = squash.get() + live * (0.13 * hop.press - 0.05 * hop.air)
    return {
      transform: [
        { translateY: -HOP * live * hop.air },
        { rotate: `${5 * live * hop.side * hop.air}deg` },
        { scaleX: 1 + 0.7 * flat },
        { scaleY: 1 - flat },
      ],
    }
  })
  const leftOutline = useArm(pose, still, LEFT)
  const left = useArm(pose, still, LEFT)
  const rightOutline = useArm(pose, still, RIGHT)
  const right = useArm(pose, still, RIGHT)
  const glow = useAnimatedProps(() => ({ opacity: busy.get() * (0.35 - 0.25 * Math.cos(4 * Math.PI * beat.get())) }))
  const face = useAnimatedProps(() => placed([1, 0, 0, 1, 0, 14 * grip.get()]))
  const caret = useAnimatedProps(() => ({ opacity: busy.get() > 0.5 && (beat.get() * 2) % 1 > 0.5 ? 0.15 : 1 }))

  return (
    <View style={styles.box}>
      <Animated.View style={[styles.figure, figure]}>
        <Svg width={CANVAS} height={CANVAS} viewBox={`${-MARGIN} ${-MARGIN} ${RIG + 2 * MARGIN} ${RIG + 2 * MARGIN}`} fill="none">
          <Defs>
            <LinearGradient id={body} x1={279} y1={766} x2={736} y2={334} gradientUnits="userSpaceOnUse">
              <Stop offset={0} stopColor={palette.bodyD} />
              <Stop offset={0.46} stopColor={palette.bodyM} />
              <Stop offset={1} stopColor={palette.bodyL} />
            </LinearGradient>
            <LinearGradient id={mark} x1={380} y1={696} x2={492} y2={557} gradientUnits="userSpaceOnUse">
              <Stop offset={0} stopColor={palette.markD} />
              <Stop offset={0.55} stopColor={palette.markM} />
              <Stop offset={1} stopColor={palette.markL} />
            </LinearGradient>
          </Defs>
          <G transform="translate(512 528) scale(1.3) translate(-512 -512)">
            <AnimatedGroup animatedProps={leftOutline}>
              <Rect x={151} y={476} width={164} height={247} rx={82} fill="#fff" />
            </AnimatedGroup>
            <AnimatedGroup animatedProps={rightOutline}>
              <Rect x={709} y={476} width={164} height={247} rx={82} fill="#fff" />
            </AnimatedGroup>
            <Path d={BODY_SHELL_PATH} fill="#fff" />
            <Path d={NECK} fill="#fff" stroke="#fff" strokeWidth={84} strokeLinejoin="round" />
            <Circle cx={512} cy={229} r={116} fill="#fff" />
            <Path d={NECK} fill={`url(#${body})`} />
            <Path d={BODY_PATH} fill={`url(#${body})`} />
            <AnimatedGroup animatedProps={left}>
              <Rect x={188} y={514} width={90} height={171} rx={45} fill={`url(#${body})`} />
            </AnimatedGroup>
            <AnimatedGroup animatedProps={right}>
              <Rect x={746} y={514} width={90} height={171} rx={45} fill={`url(#${body})`} />
            </AnimatedGroup>
            <Path d={VISOR_PATH} fill="#fff" />
            <AnimatedCircle cx={512} cy={229} r={96} fill={LIGHT} animatedProps={glow} />
            <Circle cx={512} cy={229} r={73} fill={LIGHT} />
            <AnimatedGroup animatedProps={face}>
              <Path d="M384 560 478 624 384 688" stroke={`url(#${mark})`} strokeWidth={44} strokeLinecap="round" strokeLinejoin="round" />
              <AnimatedPath d="M524 691h120" stroke={LIGHT} strokeWidth={38} strokeLinecap="round" animatedProps={caret} />
            </AnimatedGroup>
          </G>
        </Svg>
      </Animated.View>
      <View style={styles.sparks}>
        {SPARKS.map((_, index) => (
          <Spark key={index} pose={pose} index={index} />
        ))}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  box: { width: HOP_MASCOT_SIZE, height: HOP_MASCOT_SIZE, alignItems: 'center', justifyContent: 'center' },
  figure: { width: CANVAS, height: CANVAS, transformOrigin: '50% 85%' },
  sparks: { position: 'absolute', top: -2, left: HOP_MASCOT_SIZE / 2 - SPARK_SIZE / 2 },
  spark: { position: 'absolute', width: SPARK_SIZE, height: SPARK_SIZE, borderRadius: 1, backgroundColor: LIGHT },
})
