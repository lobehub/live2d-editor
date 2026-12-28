export type WorkspaceMode = 'edit' | 'preview';

export const WORKSPACE_MODES: readonly WorkspaceMode[] = ['edit', 'preview'];

const STORAGE_KEY = 'l2d-workspace-mode';

export const isWorkspaceMode = (value: unknown): value is WorkspaceMode =>
  value === 'edit' || value === 'preview';

/**
 * Resolves the initial workspace mode with priority:
 * URL query (`?mode=preview|edit`) > explicit `defaultMode` > remembered `localStorage` choice > `'edit'`.
 */
export function resolveWorkspaceMode(opts: {
  defaultMode?: WorkspaceMode;
  search?: string;
  stored?: string | null;
} = {}): WorkspaceMode {
  if (opts.search) {
    try {
      const param = new URLSearchParams(opts.search).get('mode');
      if (isWorkspaceMode(param)) return param;
    } catch {
      // ignore malformed query strings
    }
  }
  if (isWorkspaceMode(opts.defaultMode)) return opts.defaultMode;
  if (isWorkspaceMode(opts.stored)) return opts.stored;
  return 'edit';
}

export function readWorkspaceMode(defaultMode?: WorkspaceMode): WorkspaceMode {
  let search = '';
  let stored: string | null = null;
  try {
    if (typeof location !== 'undefined') search = location.search;
  } catch {
    // non-browser environment
  }
  try {
    if (typeof localStorage !== 'undefined') stored = localStorage.getItem(STORAGE_KEY);
  } catch {
    // blocked storage
  }
  return resolveWorkspaceMode({ defaultMode, search, stored });
}

export function rememberWorkspaceMode(mode: WorkspaceMode): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // blocked storage: the choice is just not remembered
  }
}

/**
 * Computes the effective stage rendering flags for the active workspace mode.
 * Preview mode cleanly suppresses edit-inspection overlays (wireframe mesh, 3D explode, solo isolation)
 * without destroying the user's edit-mode toggles when they return to Edit mode.
 */
export function effectiveRenderState(state: {
  explode: boolean;
  mesh: boolean;
  solo: string | null;
  workspaceMode: WorkspaceMode;
}): { explode: boolean; mesh: boolean; solo: string | null } {
  if (state.workspaceMode === 'preview') {
    return { explode: false, mesh: false, solo: null };
  }
  return { explode: state.explode, mesh: state.mesh, solo: state.solo };
}
