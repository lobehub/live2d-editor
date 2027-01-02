import { extractImportFileName } from '../lib/importUrl.ts';
import { createLocalPlatform } from './local.ts';
import { indexedDb, memoryDb } from './localDb.ts';
import type { PlatformServices } from './types.ts';

export type { PlatformServices } from './types.ts';

let current: PlatformServices | null = null;

/** Until the host app sets one, works are kept in this browser (see ./local.ts). */
const platform = (): PlatformServices => (current ??= createLocalPlatform({ db: typeof indexedDB === 'undefined' ? memoryDb() : indexedDb() }));

/** Replace the platform the editor talks to (call before the app renders). */
export const setPlatform = (platform: PlatformServices): void => {
  current = platform;
};

/** Whether the platform can submit packs to the LobePet store; the entry is hidden when it cannot. */
export const hasStore = (): boolean => !!platform().store;

/** Whether the platform can publish to the workshop; the entry is hidden when it cannot. */
export const hasWorkshop = (): boolean => !!platform().workshop;

/** Whether the platform supports cloning a custom voice from reference audio. */
export const hasVoiceClone = (): boolean => typeof platform().ai.cloneVoice === 'function';

/** Whether the platform provides a community character recipe feed & publishing flow. */
export const hasCommunityRecipes = (): boolean => !!platform().recipes;

/** Whether the platform provides a personal voice library. */
export const hasVoiceLibrary = (): boolean => !!platform().voices;

export const getPlatform = (): PlatformServices => platform();

export * from './contract.ts';

// lobehub
export const fetchImagePricing: PlatformServices['ai']['fetchImagePricing'] = ((...args: never[]) => (platform().ai.fetchImagePricing as (...a: never[]) => unknown)(...args)) as never;
export const fetchTtsPricing = (): Promise<Awaited<ReturnType<NonNullable<PlatformServices['ai']['fetchTtsPricing']>>>> =>
  platform().ai.fetchTtsPricing?.() ?? Promise.resolve({});
export const listImageModels = (): Promise<Awaited<ReturnType<NonNullable<PlatformServices['ai']['listImageModels']>>>> =>
  platform().ai.listImageModels?.() ?? Promise.resolve([]);
export const fetchSession: PlatformServices['account']['fetchSession'] = ((...args: never[]) => (platform().account.fetchSession as (...a: never[]) => unknown)(...args)) as never;
export const fetchBilling = (): Promise<Awaited<ReturnType<NonNullable<PlatformServices['account']['fetchBilling']>>>> =>
  platform().account.fetchBilling?.() ?? Promise.resolve(null);
export const enableOverflow = (): Promise<boolean> =>
  platform().account.enableOverflow?.() ?? Promise.resolve(false);
export const signOut: PlatformServices['account']['signOut'] = ((...args: never[]) => (platform().account.signOut as (...a: never[]) => unknown)(...args)) as never;
export const signInUrl: PlatformServices['account']['signInUrl'] = ((...args: never[]) => (platform().account.signInUrl as (...a: never[]) => unknown)(...args)) as never;
export const askAssistant: PlatformServices['ai']['askAssistant'] = ((...args: never[]) => (platform().ai.askAssistant as (...a: never[]) => unknown)(...args)) as never;
export const fetchGeneratedBlob: PlatformServices['ai']['fetchGeneratedBlob'] = ((...args: never[]) => (platform().ai.fetchGeneratedBlob as (...a: never[]) => unknown)(...args)) as never;
export const fetchImportFile = async (url: string): Promise<{ blob: Blob; name: string }> => {
  const custom = platform().ai.fetchImportFile;
  if (custom) return custom(url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`import fetch: ${res.status}`);
  const blob = await res.blob();
  return { blob, name: extractImportFileName(url, res.headers.get('content-disposition'), res.headers.get('content-type')) };
};
export const generateImage: PlatformServices['ai']['generateImage'] = ((...args: never[]) => (platform().ai.generateImage as (...a: never[]) => unknown)(...args)) as never;
export const generateImages = async (
  req: Parameters<PlatformServices['ai']['generateImage']>[0],
  opts?: Parameters<PlatformServices['ai']['generateImage']>[1],
): Promise<Awaited<ReturnType<PlatformServices['ai']['generateImage']>>[]> => {
  const batch = platform().ai.generateImages;
  if (batch) return batch(req, opts);
  return [await platform().ai.generateImage(req, opts)];
};
export const uploadReference: PlatformServices['ai']['uploadReference'] = ((...args: never[]) => (platform().ai.uploadReference as (...a: never[]) => unknown)(...args)) as never;
export const createImageTopic: PlatformServices['ai']['createImageTopic'] = ((...args: never[]) => (platform().ai.createImageTopic as (...a: never[]) => unknown)(...args)) as never;
export const detectFaceLayout = (imageUrl: string): Promise<Awaited<ReturnType<NonNullable<PlatformServices['ai']['detectFaceLayout']>>>> =>
  platform().ai.detectFaceLayout?.(imageUrl) ?? Promise.resolve(null);
export const analyzeSplitParts = (imageUrl: string): Promise<Awaited<ReturnType<NonNullable<PlatformServices['ai']['analyzeSplitParts']>>>> =>
  platform().ai.analyzeSplitParts?.(imageUrl) ?? Promise.resolve(null);
export const detectParts: PlatformServices['ai']['detectParts'] = ((...args: never[]) => (platform().ai.detectParts as (...a: never[]) => unknown)(...args)) as never;
export const synthesizeSpeech: PlatformServices['ai']['synthesizeSpeech'] = ((...args: never[]) => (platform().ai.synthesizeSpeech as (...a: never[]) => unknown)(...args)) as never;
export const cloneVoice = (
  input: Parameters<NonNullable<PlatformServices['ai']['cloneVoice']>>[0],
): ReturnType<NonNullable<PlatformServices['ai']['cloneVoice']>> => {
  const fn = platform().ai.cloneVoice;
  if (!fn) return Promise.reject(new Error('Voice cloning is not available in this environment'));
  return fn(input);
};
// projects
export const deleteDraft: PlatformServices['projects']['deleteDraft'] = ((...args: never[]) => (platform().projects.deleteDraft as (...a: never[]) => unknown)(...args)) as never;
export const deleteProject: PlatformServices['projects']['deleteProject'] = ((...args: never[]) => (platform().projects.deleteProject as (...a: never[]) => unknown)(...args)) as never;
export const fetchProjectFile: PlatformServices['projects']['fetchProjectFile'] = ((...args: never[]) => (platform().projects.fetchProjectFile as (...a: never[]) => unknown)(...args)) as never;
export const getDraft: PlatformServices['projects']['getDraft'] = ((...args: never[]) => (platform().projects.getDraft as (...a: never[]) => unknown)(...args)) as never;
export const listDrafts: PlatformServices['projects']['listDrafts'] = ((...args: never[]) => (platform().projects.listDrafts as (...a: never[]) => unknown)(...args)) as never;
export const listProjects: PlatformServices['projects']['listProjects'] = ((...args: never[]) => (platform().projects.listProjects as (...a: never[]) => unknown)(...args)) as never;
export const getProject: PlatformServices['projects']['getProject'] = ((...args: never[]) => (platform().projects.getProject as (...a: never[]) => unknown)(...args)) as never;
export const newProjectId: PlatformServices['projects']['newProjectId'] = ((...args: never[]) => (platform().projects.newProjectId as (...a: never[]) => unknown)(...args)) as never;
export const saveDraft: PlatformServices['projects']['saveDraft'] = ((...args: never[]) => (platform().projects.saveDraft as (...a: never[]) => unknown)(...args)) as never;
export const saveProject: PlatformServices['projects']['saveProject'] = ((...args: never[]) => (platform().projects.saveProject as (...a: never[]) => unknown)(...args)) as never;
export const listVersions: PlatformServices['projects']['listVersions'] = ((...args: never[]) => (platform().projects.listVersions as (...a: never[]) => unknown)(...args)) as never;
export const noteVersion: PlatformServices['projects']['noteVersion'] = ((...args: never[]) => (platform().projects.noteVersion as (...a: never[]) => unknown)(...args)) as never;
export const pinVersion: PlatformServices['projects']['pinVersion'] = ((...args: never[]) => (platform().projects.pinVersion as (...a: never[]) => unknown)(...args)) as never;
export const removeVersion: PlatformServices['projects']['removeVersion'] = ((...args: never[]) => (platform().projects.removeVersion as (...a: never[]) => unknown)(...args)) as never;
export const restoreVersion: PlatformServices['projects']['restoreVersion'] = ((...args: never[]) => (platform().projects.restoreVersion as (...a: never[]) => unknown)(...args)) as never;
export const renameProject: PlatformServices['projects']['renameProject'] = ((...args: never[]) => (platform().projects.renameProject as (...a: never[]) => unknown)(...args)) as never;
export const projectFileUrl: PlatformServices['projects']['projectFileUrl'] = ((...args: never[]) => (platform().projects.projectFileUrl as (...a: never[]) => unknown)(...args)) as never;
// gallery
export const addToGallery: PlatformServices['gallery']['addToGallery'] = ((...args: never[]) => (platform().gallery.addToGallery as (...a: never[]) => unknown)(...args)) as never;
export const deleteGalleryItem: PlatformServices['gallery']['deleteGalleryItem'] = ((...args: never[]) => (platform().gallery.deleteGalleryItem as (...a: never[]) => unknown)(...args)) as never;
export const fetchGalleryBlob: PlatformServices['gallery']['fetchGalleryBlob'] = ((...args: never[]) => (platform().gallery.fetchGalleryBlob as (...a: never[]) => unknown)(...args)) as never;
export const galleryFileUrl: PlatformServices['gallery']['galleryFileUrl'] = ((...args: never[]) => (platform().gallery.galleryFileUrl as (...a: never[]) => unknown)(...args)) as never;
export const listGallery: PlatformServices['gallery']['listGallery'] = ((...args: never[]) => (platform().gallery.listGallery as (...a: never[]) => unknown)(...args)) as never;
// voices
export const deleteVoice = (id: string): Promise<void> => platform().voices!.deleteVoice(id);
export const listVoices = (): Promise<Awaited<ReturnType<NonNullable<PlatformServices['voices']>['listVoices']>>> =>
  platform().voices?.listVoices() ?? Promise.resolve([]);
export const renameVoice = (id: string, name: string): ReturnType<NonNullable<PlatformServices['voices']>['renameVoice']> =>
  platform().voices!.renameVoice(id, name);
export const saveVoice = (
  input: Parameters<NonNullable<PlatformServices['voices']>['saveVoice']>[0],
): ReturnType<NonNullable<PlatformServices['voices']>['saveVoice']> => platform().voices!.saveVoice(input);
export const updateVoice = (
  id: string,
  patch: Parameters<NonNullable<NonNullable<PlatformServices['voices']>['updateVoice']>>[1],
): Promise<Awaited<ReturnType<NonNullable<PlatformServices['voices']>['renameVoice']>>> => {
  const voices = platform().voices!;
  if (voices.updateVoice) return voices.updateVoice(id, patch);
  if (patch.name) return voices.renameVoice(id, patch.name);
  return Promise.reject(new Error('Voice metadata update is not supported by this platform'));
};
export const voiceSampleUrl = (id: string): string => platform().voices?.voiceSampleUrl(id) ?? '';
// workshop
export const getTerms: NonNullable<PlatformServices['workshop']>['getTerms'] = ((...args: never[]) => (platform().workshop!.getTerms as (...a: never[]) => unknown)(...args)) as never;
export const listMine: NonNullable<PlatformServices['workshop']>['listMine'] = ((...args: never[]) => (platform().workshop!.listMine as (...a: never[]) => unknown)(...args)) as never;
export const listWorkshop: NonNullable<PlatformServices['workshop']>['listWorkshop'] = ((...args: never[]) => (platform().workshop!.listWorkshop as (...a: never[]) => unknown)(...args)) as never;
export const reportItem: NonNullable<PlatformServices['workshop']>['reportItem'] = ((...args: never[]) => (platform().workshop!.reportItem as (...a: never[]) => unknown)(...args)) as never;
export const submitItem: NonNullable<PlatformServices['workshop']>['submitItem'] = ((...args: never[]) => (platform().workshop!.submitItem as (...a: never[]) => unknown)(...args)) as never;
export const withdrawItem: NonNullable<PlatformServices['workshop']>['withdrawItem'] = ((...args: never[]) => (platform().workshop!.withdrawItem as (...a: never[]) => unknown)(...args)) as never;
export const workshopFileUrl: NonNullable<PlatformServices['workshop']>['workshopFileUrl'] = ((...args: never[]) => (platform().workshop!.workshopFileUrl as (...a: never[]) => unknown)(...args)) as never;
export const generatedImageUrl: PlatformServices['ai']['generatedImageUrl'] = ((...args: never[]) => (platform().ai.generatedImageUrl as (...a: never[]) => unknown)(...args)) as never;

// community character recipes
export const listCommunityRecipes = (
  opts?: Parameters<NonNullable<PlatformServices['recipes']>['listRecipes']>[0],
): ReturnType<NonNullable<PlatformServices['recipes']>['listRecipes']> =>
  platform().recipes?.listRecipes(opts) ?? Promise.resolve([]);
export const publishCommunityRecipe = (
  input: Parameters<NonNullable<PlatformServices['recipes']>['publishRecipe']>[0],
): ReturnType<NonNullable<PlatformServices['recipes']>['publishRecipe']> => {
  const fn = platform().recipes?.publishRecipe;
  if (!fn) return Promise.reject(new Error('Community recipes are not available on this platform'));
  return fn(input);
};
export const remixCommunityRecipe = (id: string): Promise<void> =>
  platform().recipes?.remixRecipe(id) ?? Promise.resolve();
export const toggleLikeCommunityRecipe = (id: string): Promise<{ liked: boolean; likesCount: number }> => {
  const fn = platform().recipes?.toggleLikeRecipe;
  if (!fn) return Promise.reject(new Error('Community recipes are not available on this platform'));
  return fn(id);
};
export const deleteCommunityRecipe = (id: string): Promise<void> =>
  platform().recipes?.deleteRecipe(id) ?? Promise.resolve();

// store
export const publishToStore: NonNullable<PlatformServices['store']>['publish'] = (input, opts) => platform().store!.publish(input, opts);
export const listMyStore: NonNullable<PlatformServices['store']>['listMine'] = () => platform().store!.listMine();
