import type { ModelCatalogItem } from '../../stores/modelCatalogStore'

export const PERSISTENT_SYSTEM_ACTION_ID = 'persistent'

export function isPersistentSlashCommand(text: string): boolean {
  return text.trim().toLowerCase() === '/persistent'
}

export function findPersistentModels(catalog: readonly ModelCatalogItem[]): ModelCatalogItem[] {
  return catalog.filter((model) =>
    model.reasoning?.supportedEfforts.some((option) => option.effort === 'persistent') === true
  )
}
