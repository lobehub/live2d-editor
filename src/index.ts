/**
 * @lobehub/live2d-editor: the Live2D-style editor as a React component.
 *
 *   import { Editor, setPlatform, configureEditor } from '@lobehub/live2d-editor';
 *   import '@lobehub/ui/theme.css'; import '@lobehub/ui/global.css'; import '@lobehub/ui/style.css';
 *   setPlatform(myPlatform);                       // account, AI, storage; default: works are kept in this browser
 *   configureEditor({ assetsBase: '/editor/' });   // where sample/ and voices/ are served
 *   <Editor />
 *
 * The editor talks to the outside world only through `PlatformServices` (see ./platform/types.ts).
 */
export { App as Editor } from './ui/App.tsx';
export { configureEditor, type EditorConfig } from './config.ts';
export {
  getPlatform,
  hasWorkshop,
  setPlatform,
  type PlatformServices,
} from './platform/index.ts';
export { createLocalPlatform, type LocalPlatformOptions } from './platform/local.ts';
export { indexedDb, type LocalDb, memoryDb } from './platform/localDb.ts';
