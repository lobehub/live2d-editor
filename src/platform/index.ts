import { lobehubPlatform } from './lobehub.ts';
import type { PlatformServices } from './types.ts';

export type { PlatformServices } from './types.ts';
export { lobehubPlatform } from './lobehub.ts';

let current: PlatformServices = lobehubPlatform;

/** Replace the platform the editor talks to (call before the app renders). */
export const setPlatform = (platform: PlatformServices): void => {
  current = platform;
};

/** Whether the platform can publish to the workshop; the entry is hidden when it cannot. */
export const hasWorkshop = (): boolean => !!current.workshop;

export const getPlatform = (): PlatformServices => current;

// Types and error classes the editor shares with the platform. They still live next to the LobeHub
// implementation and move into this folder when that implementation leaves the repository.
export type { GeneratedImage, LobehubUser, ReferenceMode, SessionInfo, SpeechOptions } from '../lib/lobehub.ts';
export { buildPrototypePrompt, DEFAULT_MODEL, NotSignedInError } from '../lib/lobehub.ts';
export type { GalleryItem } from '../lib/gallery.ts';
export type { DraftRow, ProjectDetail, ProjectRow, SplitMeta, VersionRow } from '../lib/projects.ts';
export type { WorkshopItem, WorkshopStatus, WorkshopTerms } from '../lib/workshop.ts';
export { UploadBannedError } from '../lib/workshop.ts';

// lobehub
export const fetchImagePricing: PlatformServices['ai']['fetchImagePricing'] = ((...args: never[]) => (current.ai.fetchImagePricing as (...a: never[]) => unknown)(...args)) as never;
export const fetchSession: PlatformServices['account']['fetchSession'] = ((...args: never[]) => (current.account.fetchSession as (...a: never[]) => unknown)(...args)) as never;
export const signOut: PlatformServices['account']['signOut'] = ((...args: never[]) => (current.account.signOut as (...a: never[]) => unknown)(...args)) as never;
export const signInUrl: PlatformServices['account']['signInUrl'] = ((...args: never[]) => (current.account.signInUrl as (...a: never[]) => unknown)(...args)) as never;
export const askAssistant: PlatformServices['ai']['askAssistant'] = ((...args: never[]) => (current.ai.askAssistant as (...a: never[]) => unknown)(...args)) as never;
export const fetchGeneratedBlob: PlatformServices['ai']['fetchGeneratedBlob'] = ((...args: never[]) => (current.ai.fetchGeneratedBlob as (...a: never[]) => unknown)(...args)) as never;
export const generateImage: PlatformServices['ai']['generateImage'] = ((...args: never[]) => (current.ai.generateImage as (...a: never[]) => unknown)(...args)) as never;
export const uploadReference: PlatformServices['ai']['uploadReference'] = ((...args: never[]) => (current.ai.uploadReference as (...a: never[]) => unknown)(...args)) as never;
export const createImageTopic: PlatformServices['ai']['createImageTopic'] = ((...args: never[]) => (current.ai.createImageTopic as (...a: never[]) => unknown)(...args)) as never;
export const detectParts: PlatformServices['ai']['detectParts'] = ((...args: never[]) => (current.ai.detectParts as (...a: never[]) => unknown)(...args)) as never;
export const synthesizeSpeech: PlatformServices['ai']['synthesizeSpeech'] = ((...args: never[]) => (current.ai.synthesizeSpeech as (...a: never[]) => unknown)(...args)) as never;
// projects
export const deleteDraft: PlatformServices['projects']['deleteDraft'] = ((...args: never[]) => (current.projects.deleteDraft as (...a: never[]) => unknown)(...args)) as never;
export const deleteProject: PlatformServices['projects']['deleteProject'] = ((...args: never[]) => (current.projects.deleteProject as (...a: never[]) => unknown)(...args)) as never;
export const fetchProjectFile: PlatformServices['projects']['fetchProjectFile'] = ((...args: never[]) => (current.projects.fetchProjectFile as (...a: never[]) => unknown)(...args)) as never;
export const getDraft: PlatformServices['projects']['getDraft'] = ((...args: never[]) => (current.projects.getDraft as (...a: never[]) => unknown)(...args)) as never;
export const listDrafts: PlatformServices['projects']['listDrafts'] = ((...args: never[]) => (current.projects.listDrafts as (...a: never[]) => unknown)(...args)) as never;
export const listProjects: PlatformServices['projects']['listProjects'] = ((...args: never[]) => (current.projects.listProjects as (...a: never[]) => unknown)(...args)) as never;
export const getProject: PlatformServices['projects']['getProject'] = ((...args: never[]) => (current.projects.getProject as (...a: never[]) => unknown)(...args)) as never;
export const newProjectId: PlatformServices['projects']['newProjectId'] = ((...args: never[]) => (current.projects.newProjectId as (...a: never[]) => unknown)(...args)) as never;
export const saveDraft: PlatformServices['projects']['saveDraft'] = ((...args: never[]) => (current.projects.saveDraft as (...a: never[]) => unknown)(...args)) as never;
export const saveProject: PlatformServices['projects']['saveProject'] = ((...args: never[]) => (current.projects.saveProject as (...a: never[]) => unknown)(...args)) as never;
export const listVersions: PlatformServices['projects']['listVersions'] = ((...args: never[]) => (current.projects.listVersions as (...a: never[]) => unknown)(...args)) as never;
export const noteVersion: PlatformServices['projects']['noteVersion'] = ((...args: never[]) => (current.projects.noteVersion as (...a: never[]) => unknown)(...args)) as never;
export const pinVersion: PlatformServices['projects']['pinVersion'] = ((...args: never[]) => (current.projects.pinVersion as (...a: never[]) => unknown)(...args)) as never;
export const removeVersion: PlatformServices['projects']['removeVersion'] = ((...args: never[]) => (current.projects.removeVersion as (...a: never[]) => unknown)(...args)) as never;
export const restoreVersion: PlatformServices['projects']['restoreVersion'] = ((...args: never[]) => (current.projects.restoreVersion as (...a: never[]) => unknown)(...args)) as never;
export const renameProject: PlatformServices['projects']['renameProject'] = ((...args: never[]) => (current.projects.renameProject as (...a: never[]) => unknown)(...args)) as never;
export const projectFileUrl: PlatformServices['projects']['projectFileUrl'] = ((...args: never[]) => (current.projects.projectFileUrl as (...a: never[]) => unknown)(...args)) as never;
// gallery
export const addToGallery: PlatformServices['gallery']['addToGallery'] = ((...args: never[]) => (current.gallery.addToGallery as (...a: never[]) => unknown)(...args)) as never;
export const deleteGalleryItem: PlatformServices['gallery']['deleteGalleryItem'] = ((...args: never[]) => (current.gallery.deleteGalleryItem as (...a: never[]) => unknown)(...args)) as never;
export const fetchGalleryBlob: PlatformServices['gallery']['fetchGalleryBlob'] = ((...args: never[]) => (current.gallery.fetchGalleryBlob as (...a: never[]) => unknown)(...args)) as never;
export const galleryFileUrl: PlatformServices['gallery']['galleryFileUrl'] = ((...args: never[]) => (current.gallery.galleryFileUrl as (...a: never[]) => unknown)(...args)) as never;
export const listGallery: PlatformServices['gallery']['listGallery'] = ((...args: never[]) => (current.gallery.listGallery as (...a: never[]) => unknown)(...args)) as never;
// workshop
export const getTerms: NonNullable<PlatformServices['workshop']>['getTerms'] = ((...args: never[]) => (current.workshop!.getTerms as (...a: never[]) => unknown)(...args)) as never;
export const listMine: NonNullable<PlatformServices['workshop']>['listMine'] = ((...args: never[]) => (current.workshop!.listMine as (...a: never[]) => unknown)(...args)) as never;
export const listWorkshop: NonNullable<PlatformServices['workshop']>['listWorkshop'] = ((...args: never[]) => (current.workshop!.listWorkshop as (...a: never[]) => unknown)(...args)) as never;
export const reportItem: NonNullable<PlatformServices['workshop']>['reportItem'] = ((...args: never[]) => (current.workshop!.reportItem as (...a: never[]) => unknown)(...args)) as never;
export const submitItem: NonNullable<PlatformServices['workshop']>['submitItem'] = ((...args: never[]) => (current.workshop!.submitItem as (...a: never[]) => unknown)(...args)) as never;
export const withdrawItem: NonNullable<PlatformServices['workshop']>['withdrawItem'] = ((...args: never[]) => (current.workshop!.withdrawItem as (...a: never[]) => unknown)(...args)) as never;
export const workshopFileUrl: NonNullable<PlatformServices['workshop']>['workshopFileUrl'] = ((...args: never[]) => (current.workshop!.workshopFileUrl as (...a: never[]) => unknown)(...args)) as never;
