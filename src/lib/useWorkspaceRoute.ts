import { useCallback, useEffect, useState } from 'react';
import {
  isWorkspacePath,
  normalizeWorkspacePath,
  parseWorkspacePath,
  workspacePath,
  type ExplorerView,
  type WorkspaceRoute,
} from './workspace-routes';

/**
 * History-API binding for workspace routing.
 *
 * - Reads the current route from `window.location.pathname`.
 * - `navigate(view)` pushes the canonical path, preserving the query string
 *   (payment returns, reset flows, and marketing params must survive).
 * - Listens to `popstate` so browser back/forward moves between destinations.
 * - Same-path navigations are no-ops (no duplicate history entries).
 */
export function useWorkspaceRoute(): {
  route: WorkspaceRoute;
  navigate: (view: ExplorerView) => void;
} {
  const readRoute = (): WorkspaceRoute =>
    typeof window === 'undefined'
      ? { destination: 'home', view: 'dashboard', path: '/workspace' }
      : parseWorkspacePath(window.location.pathname);

  const [route, setRoute] = useState<WorkspaceRoute>(readRoute);

  useEffect(() => {
    const onPopState = () => setRoute(readRoute());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((view: ExplorerView) => {
    if (typeof window === 'undefined') return;
    const target = workspacePath(view);
    const current = normalizeWorkspacePath(window.location.pathname);
    if (current === target) {
      // Same destination (e.g. re-clicking the active pill): still sync state
      // in case the URL was edited without a popstate firing.
      setRoute(parseWorkspacePath(target));
      return;
    }
    window.history.pushState({}, '', `${target}${window.location.search}`);
    setRoute(parseWorkspacePath(target));
  }, []);

  return { route, navigate };
}

/**
 * True while the browser is at a workspace URL. Used by App to keep the
 * workspace mounted across back/forward (including back to landing, which
 * exits the workspace).
 */
export function useIsWorkspacePath(): boolean {
  const [isWorkspace, setIsWorkspace] = useState<boolean>(
    () => typeof window !== 'undefined' && isWorkspacePath(window.location.pathname)
  );

  useEffect(() => {
    const sync = () => setIsWorkspace(isWorkspacePath(window.location.pathname));
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  return isWorkspace;
}
