import { normalizeAgentSplitUrl } from './lib/importUrl.ts';

/**
 * Where the editor finds the static files it loads at run time (the built-in characters and the generic voice clips). The app
 * serves them from its own `public/` folder; an app that embeds the editor as a package points these at its own copy or a CDN
 * with `configureEditor` before it renders.
 */
export interface EditorConfig {
  /** Folder (URL, ending in `/`) that holds `sample/` and `voices/`; default: the app's base path. */
  assetsBase?: string;
  /** Full address of the samples index (`index.json`); default: `<assetsBase>sample/index.json`. */
  samplesUrl?: string;
  /** Optional shared LobeHub Agent URL (e.g. `https://lobehub.com/a/live2d`) shown as a conversational split entry in "New character / look". */
  agentSplitUrl?: string;
}

const CUSTOM_AGENT_SPLIT_URL_KEY = 'l2d-custom-agent-split-url';

let config: EditorConfig = {};

export const configureEditor = (next: EditorConfig): void => {
  config = { ...config, ...next };
};

export const assetsBase = (): string => config.assetsBase ?? import.meta.env.BASE_URL;
export const configuredSamplesUrl = (): string | undefined => config.samplesUrl;
export const configuredAgentSplitUrl = (): string | undefined => config.agentSplitUrl?.trim() || undefined;

/** Reads the user's locally saved custom split Agent URL override (e.g. a private heterogeneous Agent), if valid. */
export const customAgentSplitUrl = (): string | undefined => {
  try {
    if (typeof localStorage === 'undefined') return undefined;
    return normalizeAgentSplitUrl(localStorage.getItem(CUSTOM_AGENT_SPLIT_URL_KEY)) ?? undefined;
  } catch {
    return undefined;
  }
};

/** Persists or clears the user's local split Agent URL override without affecting other users. */
export const setCustomAgentSplitUrl = (raw: string | null | undefined): string | undefined => {
  const normalized = normalizeAgentSplitUrl(raw);
  try {
    if (typeof localStorage !== 'undefined') {
      if (normalized) localStorage.setItem(CUSTOM_AGENT_SPLIT_URL_KEY, normalized);
      else localStorage.removeItem(CUSTOM_AGENT_SPLIT_URL_KEY);
    }
  } catch {
    // ignore storage errors in restricted contexts
  }
  return normalized ?? undefined;
};

/** Effective split Agent URL: user's local custom override when set, otherwise the host's configured default. */
export const effectiveAgentSplitUrl = (): string | undefined => customAgentSplitUrl() ?? configuredAgentSplitUrl();
