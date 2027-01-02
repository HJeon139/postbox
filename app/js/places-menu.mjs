// The places menu: every project, with how many agents need the person there (#432). The top bar’s mark opens it.

import { needsYou, S } from './client.mjs';
import { navigate, openMenu } from './ui.mjs';

function projectPlaces(projects, currentId, needsIn, open) {
  return projects.map((project) => ({
    label: project.name,
    desc: needsIn(project.id) ? `${needsIn(project.id)} need you` : (project.folder ?? '').replace(/^\/Users\/[^/]+/, '~'),
    icon: 'folder',
    current: project.id === currentId,
    kbd: project.id === currentId ? '✓' : null,
    run: () => open(project.id),
  }));
}

/**
 * Opens the places menu: every project, from anywhere, read when it opens, since what it opens from isn’t rebuilt for
 * another project’s change (#986). openSettings comes from the caller: sheets.mjs reaches this module through the shell
 * (#312).
 * @param {HTMLElement} anchor @param {string | null} projectId  the project the person is in @param {(tab: string) => void} openSettings
 */
export function openPlaces(anchor, projectId, openSettings) {
  const needsIn = (/** @type {string} */ id) => needsYou().filter((se) => S().threads[se.threadId]?.projectId === id).length;
  openMenu(
    anchor,
    [
      { heading: 'Projects' },
      ...projectPlaces(Object.values(S().projects), projectId, needsIn, (/** @type {string} */ id) => navigate(`#/p/${id}`)),
      'hr',
      { label: 'Manage projects…', icon: 'gear', run: () => openSettings('projects') },
    ],
    { label: 'Go to' },
  );
}
