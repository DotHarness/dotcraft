import type { JSX } from 'react'
import type { PluginEntry } from '../../stores/pluginStore'
import { PluginIcon, pluginSourceLabel, pluginTitle } from './PluginCatalogItem'
import styles from './PluginInterfaceList.module.css'

export function PluginInterfaceList({ plugins }: { plugins: PluginEntry[] }): JSX.Element {
  return (
    <ul className={`dc-modal__scroll ${styles.list}`}>
      {plugins.map((plugin) => (
        <li key={plugin.key} className={styles.item}>
          <PluginIcon plugin={plugin} role="list" size={28} />
          <span className={styles.name}>{pluginTitle(plugin)}</span>
          <span className={styles.developer}>{pluginSourceLabel(plugin)}</span>
        </li>
      ))}
    </ul>
  )
}
