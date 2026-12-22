import { describe, expect, it } from 'vitest';
import {
  allWorkspacePaths,
  destinationPath,
  isWorkspacePath,
  normalizeWorkspacePath,
  parseWorkspacePath,
  workspacePath,
} from './workspace-routes';

describe('workspace route map', () => {
  it('covers all 13 legacy views with unique paths', () => {
    const paths = allWorkspacePaths();
    expect(paths).toHaveLength(13);
    expect(new Set(paths).size).toBe(13);
    for (const p of paths) {
      expect(p.startsWith('/workspace')).toBe(true);
    }
  });

  it('maps every view to its canonical path', () => {
    expect(workspacePath('dashboard')).toBe('/workspace');
    expect(workspacePath('intelligence')).toBe('/workspace/intelligence');
    expect(workspacePath('context')).toBe('/workspace/intelligence/context');
    expect(workspacePath('strategy')).toBe('/workspace/intelligence/strategy');
    expect(workspacePath('campaigns')).toBe('/workspace/campaigns');
    expect(workspacePath('assets')).toBe('/workspace/creative');
    expect(workspacePath('performance')).toBe('/workspace/results');
    expect(workspacePath('approvals')).toBe('/workspace/approvals');
    expect(workspacePath('calendar')).toBe('/workspace/calendar');
    expect(workspacePath('settings')).toBe('/workspace/settings');
    expect(workspacePath('sources')).toBe('/workspace/settings/sources');
    expect(workspacePath('privacy')).toBe('/workspace/settings/privacy');
    expect(workspacePath('governance')).toBe('/workspace/settings/governance');
  });

  it('parses canonical paths back to the right view and destination', () => {
    expect(parseWorkspacePath('/workspace')).toMatchObject({ destination: 'home', view: 'dashboard' });
    expect(parseWorkspacePath('/workspace/creative')).toMatchObject({ destination: 'creative', view: 'assets' });
    expect(parseWorkspacePath('/workspace/results')).toMatchObject({ destination: 'results', view: 'performance' });
    expect(parseWorkspacePath('/workspace/settings/privacy')).toMatchObject({
      destination: 'settings',
      view: 'privacy',
    });
    expect(parseWorkspacePath('/workspace/intelligence/strategy')).toMatchObject({
      destination: 'intelligence',
      view: 'strategy',
    });
  });

  it('is case-insensitive and tolerates trailing slashes', () => {
    expect(parseWorkspacePath('/Workspace/Creative').view).toBe('assets');
    expect(parseWorkspacePath('/workspace/calendar/').view).toBe('calendar');
  });

  it('falls back to home for unknown workspace sub-paths (never blank)', () => {
    expect(parseWorkspacePath('/workspace/nope')).toMatchObject({ destination: 'home', view: 'dashboard' });
    expect(parseWorkspacePath('/workspace/settings/nope/deep').view).toBe('dashboard');
  });

  it('round-trips every view through its path', () => {
    for (const path of allWorkspacePaths()) {
      const route = parseWorkspacePath(path);
      expect(workspacePath(route.view)).toBe(path);
    }
  });

  it('maps destinations to their landing paths', () => {
    expect(destinationPath('home')).toBe('/workspace');
    expect(destinationPath('creative')).toBe('/workspace/creative');
    expect(destinationPath('settings')).toBe('/workspace/settings');
  });

  it('detects workspace paths', () => {
    expect(isWorkspacePath('/workspace')).toBe(true);
    expect(isWorkspacePath('/workspace/calendar')).toBe(true);
    expect(isWorkspacePath('/')).toBe(false);
    expect(isWorkspacePath('/discovery')).toBe(false);
  });

  it('normalizes paths', () => {
    expect(normalizeWorkspacePath('/Workspace/')).toBe('/workspace');
    expect(normalizeWorkspacePath('/')).toBe('/');
  });
});
