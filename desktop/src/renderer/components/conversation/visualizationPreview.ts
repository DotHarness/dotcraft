import { buildVisualizationDocument } from './visualizationSecurity'

const PREVIEW_FRAGMENT = '<!--__VISUALIZATION_FRAGMENT__-->'

export function createPreviewTemplate(): string {
  return buildVisualizationDocument(PREVIEW_FRAGMENT, 'light', 'en', 'preview', {
    widgetState: null,
    displayMode: 'inline',
    maxHeight: 10_000
  }, { design: 'Design', designs: 'Designs', previousDesign: 'Previous design', nextDesign: 'Next design' })
}
