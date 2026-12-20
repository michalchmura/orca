import { useViewPlace } from '@/lib/workspace/screen-history/use-view-place'
import { resolveGeneralSubPage } from '../general/general-sub-pages'
import { resolveProjectSubPage } from '../repository/project/ProjectSettingsHub'
import type { SettingsStoreModel } from './use-settings-store-model'

/** Each Settings section and its sub-page are Back/Forward steps. */
export function useSettingsPlace(
  model: Pick<
    SettingsStoreModel,
    | 'activeSectionId'
    | 'setActiveSectionId'
    | 'generalSubPage'
    | 'setGeneralSubPage'
    | 'projectSubPage'
    | 'setProjectSubPage'
  >
): void {
  const subPage = model.generalSubPage ?? model.projectSubPage
  useViewPlace(
    'section',
    subPage ? `${model.activeSectionId} ${subPage}` : model.activeSectionId,
    (place) => {
      const [section = 'general', page] = (place ?? 'general').split(' ')
      model.setActiveSectionId(section)
      model.setGeneralSubPage(section === 'general' ? resolveGeneralSubPage(page) : null)
      model.setProjectSubPage(section.startsWith('repo-') ? resolveProjectSubPage(page) : null)
    }
  )
}
