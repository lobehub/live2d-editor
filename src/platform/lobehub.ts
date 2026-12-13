import * as gallery from '../lib/gallery.ts';
import * as lobehub from '../lib/lobehub.ts';
import * as projects from '../lib/projects.ts';
import * as workshop from '../lib/workshop.ts';
import type { PlatformServices } from './types.ts';

/** The LobeHub-backed platform: LobeHub account and AI, the Studio project API, gallery and workshop. */
export const lobehubPlatform: PlatformServices = {
  account: lobehub,
  ai: lobehub,
  gallery,
  projects,
  workshop,
};
