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

let config: EditorConfig = {};

export const configureEditor = (next: EditorConfig): void => {
  config = { ...config, ...next };
};

export const assetsBase = (): string => config.assetsBase ?? import.meta.env.BASE_URL;
export const configuredSamplesUrl = (): string | undefined => config.samplesUrl;
export const configuredAgentSplitUrl = (): string | undefined => config.agentSplitUrl?.trim() || undefined;
