import { createContext, useContext, useEffect, useState } from 'react'
import { Image, Modal, Pressable, StyleSheet, View, type ImageStyle, type StyleProp } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { fileContent } from '../../core/fileView'
import { imageKey, rememberedImage, rememberImage } from '../../core/imageCache'
import type { ImageSource, ThreadImageRefSource } from '../../core/userSegments'
import { baseName } from '../../core/transcript'
import { useI18n } from '../../i18n'
import { RoundIconButton } from '../parts'
import { useTheme } from '../theme'
import { DownloadButton } from './DownloadButton'

function inlineImage(uri: string): { mimeType: string; data: string } | null {
  const match = /^data:([^;,]+);base64,/.exec(uri)
  return match ? { mimeType: match[1], data: uri.slice(match[0].length) } : null
}

function ImageViewer({ uri, name, visible, onClose }: { uri: string; name: string; visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets()
  const { t } = useI18n()
  const inline = inlineImage(uri)
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable accessibilityLabel={t('common.close')} style={styles.viewer} onPress={onClose}>
        <Image source={{ uri }} resizeMode="contain" style={styles.full} />
      </Pressable>
      <View style={[styles.bar, { top: insets.top + 8 }]}>
        {inline ? <DownloadButton name={name} mimeType={inline.mimeType} data={inline.data} tone="camera" /> : null}
        <RoundIconButton label={t('common.close')} icon="x" tone="camera" onPress={onClose} />
      </View>
    </Modal>
  )
}

export function ImageThumb({ uri, name = 'image.png', label, style }: { uri: string; name?: string; label: string; style?: StyleProp<ImageStyle> }) {
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  const [ratio, setRatio] = useState(1)
  useEffect(() => {
    let current = true
    Image.getSize(
      uri,
      (width, height) => {
        if (current && width && height) setRatio(width / height)
      },
      () => undefined,
    )
    return () => {
      current = false
    }
  }, [uri])
  return (
    <>
      <Pressable accessibilityRole="imagebutton" accessibilityLabel={label} onPress={() => setOpen(true)}>
        <Image
          source={{ uri }}
          resizeMode="cover"
          style={[styles.thumb, { aspectRatio: ratio, borderColor: colors.borderDefault, backgroundColor: colors.bgTertiary }, style]}
        />
      </Pressable>
      <ImageViewer uri={uri} name={name} visible={open} onClose={() => setOpen(false)} />
    </>
  )
}

export interface ImageReader {
  scope: string
  read: ((path: string) => Promise<string>) | null
  readThreadImage?: ((ref: ThreadImageRefSource) => Promise<{ dataBase64: string; mediaType: string }>) | null
}

export const ImageReaderContext = createContext<ImageReader | null>(null)

function ComputerImage({ path, label, style }: { path: string; label: string; style?: StyleProp<ImageStyle> }) {
  const reader = useContext(ImageReaderContext)
  const { colors } = useTheme()
  const key = reader ? imageKey(reader.scope, path) : null
  const read = reader?.read ?? null
  const [loaded, setLoaded] = useState<{ key: string; uri: string } | null>(null)
  const uri = key ? (loaded?.key === key ? loaded.uri : rememberedImage(key)) : undefined
  useEffect(() => {
    if (uri || !key || !read) return
    let current = true
    read(path).then(
      (data) => {
        const content = fileContent(path, data)
        if (!current || content.kind !== 'image') return
        rememberImage(key, content.uri)
        setLoaded({ key, uri: content.uri })
      },
      () => undefined,
    )
    return () => {
      current = false
    }
  }, [key, path, read, uri])
  if (uri) return <ImageThumb uri={uri} name={baseName(path)} label={label} style={style} />
  return <View style={[styles.thumb, styles.pending, { borderColor: colors.borderDefault, backgroundColor: colors.bgTertiary }, style]} />
}

function ThreadRefImage({ imageRef, label, style }: { imageRef: ThreadImageRefSource; label: string; style?: StyleProp<ImageStyle> }) {
  const reader = useContext(ImageReaderContext)
  const { colors } = useTheme()
  const refId = `thread-image:${imageRef.turnId}:${imageRef.itemId}:${imageRef.index}`
  const key = reader ? imageKey(reader.scope, refId) : null
  const readThreadImage = reader?.readThreadImage ?? null
  const [loaded, setLoaded] = useState<{ key: string; uri: string } | null>(null)
  const uri = key ? (loaded?.key === key ? loaded.uri : rememberedImage(key)) : undefined
  useEffect(() => {
    if (uri || !key || !readThreadImage) return
    let current = true
    readThreadImage(imageRef).then(
      ({ dataBase64, mediaType }) => {
        if (!current || !dataBase64) return
        const nextUri = `data:${mediaType || imageRef.mediaType || 'image/png'};base64,${dataBase64}`
        rememberImage(key, nextUri)
        setLoaded({ key, uri: nextUri })
      },
      () => undefined,
    )
    return () => {
      current = false
    }
  }, [imageRef, key, readThreadImage, uri])
  if (uri) return <ImageThumb uri={uri} label={label} style={style} />
  return <View style={[styles.thumb, styles.pending, { borderColor: colors.borderDefault, backgroundColor: colors.bgTertiary }, style]} />
}

export function SentImage({ source, label, style }: { source: ImageSource; label: string; style?: StyleProp<ImageStyle> }) {
  if ('uri' in source) return <ImageThumb uri={source.uri} label={label} style={style} />
  if ('imageRef' in source) return <ThreadRefImage imageRef={source.imageRef} label={label} style={style} />
  return <ComputerImage path={source.path} label={label} style={style} />
}

const styles = StyleSheet.create({
  viewer: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.92)', alignItems: 'center', justifyContent: 'center' },
  full: { width: '100%', height: '100%' },
  bar: { position: 'absolute', right: 12, flexDirection: 'row', gap: 8 },
  thumb: { borderWidth: 1, borderRadius: 12 },
  pending: { aspectRatio: 1 },
})
