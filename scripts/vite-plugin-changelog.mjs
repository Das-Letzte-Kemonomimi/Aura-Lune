// Serves `virtual:changelog-summaries`: version, date, codename and note counts of every release, so
// the app can list them without loading their text. Computed from the files, so it cannot go stale.
import path from 'node:path';
import {
  CHANGELOG_DIR,
  UNRELEASED_PATH,
  countNotes,
  readReleases,
  readUnreleased,
  releasePath,
  summarize,
} from './changelog-store.mjs';

const MODULE_ID = 'virtual:changelog-summaries';
const RESOLVED_ID = `\0${MODULE_ID}`;

export function changelogSummaries(root) {
  const dir = `${path.resolve(root, CHANGELOG_DIR).replaceAll('\\', '/')}/`;
  return {
    name: 'auralune:changelog-summaries',
    resolveId(id) {
      return id === MODULE_ID ? RESOLVED_ID : undefined;
    },
    load(id) {
      if (id !== RESOLVED_ID) return undefined;
      const releases = readReleases(root);
      for (const file of [UNRELEASED_PATH, ...releases.map(({ version }) => releasePath(version))]) {
        this.addWatchFile(path.resolve(root, file));
      }
      const summaries = { unreleased: countNotes(readUnreleased(root)), releases: releases.map(summarize) };
      return `export default ${JSON.stringify(summaries)}`;
    },
    /** Also covers a release file that was just created, which nothing imports yet. */
    hotUpdate({ file, timestamp }) {
      if (this.environment.name !== 'client' || !file.replaceAll('\\', '/').startsWith(dir)) return undefined;
      const module = this.environment.moduleGraph.getModuleById(RESOLVED_ID);
      if (module) this.environment.moduleGraph.invalidateModule(module, new Set(), timestamp, true);
      this.environment.hot.send({ type: 'full-reload' });
      return [];
    },
  };
}
