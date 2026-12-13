/**
 * What the editor needs from the platform around it: the signed-in account, AI calls, where projects and
 * the gallery are stored, and publishing. The editor only calls the functions exported here; the platform
 * decides how they are served. `lobehubPlatform` (./lobehub.ts) is the implementation shipped today; a
 * standalone build or the closed platform repository supplies its own with `setPlatform`.
 */
import type * as gallery from '../lib/gallery.ts';
import type * as lobehub from '../lib/lobehub.ts';
import type * as projects from '../lib/projects.ts';
import type * as workshop from '../lib/workshop.ts';

type Fns<M, K extends keyof M> = Pick<M, K>;

export interface PlatformServices {
  /** Account and AI generation / understanding. */
  account: Fns<typeof lobehub, 'fetchSession' | 'signOut' | 'signInUrl'>;
  ai: Fns<typeof lobehub, 'askAssistant' | 'createImageTopic' | 'detectParts' | 'fetchImagePricing' | 'fetchGeneratedBlob' | 'generateImage' | 'synthesizeSpeech' | 'uploadReference'>;
  gallery: Fns<typeof gallery, 'addToGallery' | 'deleteGalleryItem' | 'fetchGalleryBlob' | 'galleryFileUrl' | 'listGallery'>;
  projects: Fns<typeof projects, 'deleteDraft' | 'deleteProject' | 'fetchProjectFile' | 'getDraft' | 'getProject' | 'listDrafts' | 'listProjects' | 'listVersions' | 'newProjectId' | 'noteVersion' | 'pinVersion' | 'projectFileUrl' | 'removeVersion' | 'renameProject' | 'restoreVersion' | 'saveDraft' | 'saveProject'>;
  /** Publishing to the workshop; leave out to hide the entry. */
  workshop?: Fns<typeof workshop, 'getTerms' | 'listMine' | 'listWorkshop' | 'reportItem' | 'submitItem' | 'withdrawItem' | 'workshopFileUrl'>;
}
