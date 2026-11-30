export { UiLibraryError } from '../templates/template-validation.js';
export {
  type EndpointRow,
  loadEndpoint,
  resolveProjectEndpoint,
  getLibrary,
  listItems,
  listVersions,
  listGaps,
  countOpenGaps,
  buildDraftDocument,
  type PublishedLibrary,
  getPublishedSnapshot,
  publicationDraftToken
} from './library-store.js';
export {
  createLibraryFromStarter,
  syncStarterKitToLibrary,
  updateLibraryMeta,
  saveItem,
  deleteItem,
  publishLibrary,
  restoreVersionToDraft
} from './library-publication.js';
export {
  importLibraryDocument
} from './library-import.js';
export {
  type IncrementalLibraryUpdateInput,
  applyIncrementalLibraryUpdate
} from './library-incremental.js';
export {
  exportLibraryDocument,
  setGapStatus,
  reportGap,
  compileLibraryCss,
  UI_MISSING_PLACEHOLDER_CSS,
  type PageUiLibraryStatus,
  pageUiLibraryStatus,
  libraryRuntimeJs,
  backupEndpointLibrary
} from './library-runtime.js';
export {
  type IncrementalLibraryReport
} from './library-import-common.js';
