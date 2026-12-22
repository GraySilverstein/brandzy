/**
 * Workspace routing — DOM-free route map (no react-router dependency).
 *
 * The authenticated workspace was historically driven by component state
 * (`activeView`), so no destination was bookmarkable, refresh-safe, or
 * deep-linkable. This module is the single source of truth mapping URL
 * paths to workspace views. The React binding lives in
 * `useWorkspaceRoute.ts`; everything here is pure and unit-tested.
 *
 * URL structure (final 8-destination IA; all 13 legacy views retained as
 * nested destinations so nothing becomes inaccessible):
 *
 *   /workspace                        → home (dashboard)
 *   /workspace/intelligence           → intelligence
 *   /workspace/intelligence/context   → context
 *   /workspace/intelligence/strategy  → strategy
 *   /workspace/campaigns              → campaigns
 *   /workspace/creative               → assets
 *   /workspace/results                → performance
 *   /workspace/approvals              → approvals
 *   /workspace/calendar               → calendar
 *   /workspace/settings               → settings (Workspace destination root)
 *   /workspace/settings/sources       → sources
 *   /workspace/settings/privacy       → privacy
 *   /workspace/settings/governance    → governance
 *
 * Unknown /workspace/* sub-paths fall back to home (never a blank screen).
 * Query strings (payment returns, reset flows) are preserved by the hook —
 * only the pathname participates in route matching.
 */

/** Every renderable workspace view (unchanged legacy set). */
export type ExplorerView =
  | 'dashboard'
  | 'intelligence'
  | 'context'
  | 'sources'
  | 'strategy'
  | 'campaigns'
  | 'assets'
  | 'calendar'
  | 'performance'
  | 'approvals'
  | 'governance'
  | 'privacy'
  | 'settings';

/** The eight primary product destinations. */
export type WorkspaceDestination =
  | 'home'
  | 'intelligence'
  | 'campaigns'
  | 'creative'
  | 'results'
  | 'approvals'
  | 'calendar'
  | 'settings';

export interface WorkspaceRoute {
  /** Primary destination (drives the shell nav highlight). */
  destination: WorkspaceDestination;
  /** Exact view to render. */
  view: ExplorerView;
  /** Canonical path (no trailing slash except root, always lowercase). */
  path: string;
}

const TABLE: WorkspaceRoute[] = [
  { destination: 'home', view: 'dashboard', path: '/workspace' },
  { destination: 'intelligence', view: 'intelligence', path: '/workspace/intelligence' },
  { destination: 'intelligence', view: 'context', path: '/workspace/intelligence/context' },
  { destination: 'intelligence', view: 'strategy', path: '/workspace/intelligence/strategy' },
  { destination: 'campaigns', view: 'campaigns', path: '/workspace/campaigns' },
  { destination: 'creative', view: 'assets', path: '/workspace/creative' },
  { destination: 'results', view: 'performance', path: '/workspace/results' },
  { destination: 'approvals', view: 'approvals', path: '/workspace/approvals' },
  { destination: 'calendar', view: 'calendar', path: '/workspace/calendar' },
  { destination: 'settings', view: 'settings', path: '/workspace/settings' },
  { destination: 'settings', view: 'sources', path: '/workspace/settings/sources' },
  { destination: 'settings', view: 'privacy', path: '/workspace/settings/privacy' },
  { destination: 'settings', view: 'governance', path: '/workspace/settings/governance' },
];

const BY_VIEW = new Map<ExplorerView, WorkspaceRoute>(TABLE.map((r) => [r.view, r]));
const BY_PATH = new Map<string, WorkspaceRoute>(TABLE.map((r) => [r.path, r]));

/** Normalize a pathname for matching: lowercase, no trailing slash. */
export function normalizeWorkspacePath(pathname: string): string {
  const lower = (pathname || '').toLowerCase();
  return lower.length > 1 && lower.endsWith('/') ? lower.slice(0, -1) : lower;
}

/** True for /workspace and anything beneath it. */
export function isWorkspacePath(pathname: string): boolean {
  const p = normalizeWorkspacePath(pathname);
  return p === '/workspace' || p.startsWith('/workspace/');
}

/**
 * Resolve a pathname to its route. Unknown /workspace/* sub-paths fall back
 * to home so a stale bookmark never renders a blank workspace.
 */
export function parseWorkspacePath(pathname: string): WorkspaceRoute {
  const p = normalizeWorkspacePath(pathname);
  return (
    BY_PATH.get(p) ?? {
      destination: 'home',
      view: 'dashboard',
      path: '/workspace',
    }
  );
}

/** Canonical path for a view (used by all in-app navigation). */
export function workspacePath(view: ExplorerView): string {
  const route = BY_VIEW.get(view);
  if (!route) throw new Error(`Unknown workspace view: ${String(view)}`);
  return route.path;
}

/** Canonical path for a primary destination (nav shell). */
export function destinationPath(destination: WorkspaceDestination): string {
  switch (destination) {
    case 'home':
      return '/workspace';
    case 'intelligence':
      return '/workspace/intelligence';
    case 'campaigns':
      return '/workspace/campaigns';
    case 'creative':
      return '/workspace/creative';
    case 'results':
      return '/workspace/results';
    case 'approvals':
      return '/workspace/approvals';
    case 'calendar':
      return '/workspace/calendar';
    case 'settings':
      return '/workspace/settings';
  }
}

/** All canonical workspace paths (used by tests and sitemap-like checks). */
export function allWorkspacePaths(): string[] {
  return TABLE.map((r) => r.path);
}
