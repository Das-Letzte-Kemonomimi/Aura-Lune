// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { groupByMajor, visibleEntries, type ReleaseEntry } from './changelogModel';

const entry = (version: string, fixed = 1, unreleased?: boolean): ReleaseEntry => ({
  version,
  counts: { added: 0, changed: 0, fixed },
  unreleased,
});
const versions = (entries: ReleaseEntry[]) => entries.map((e) => e.version);

describe('visibleEntries', () => {
  const entries = [entry('1.1.6-dev', 1, true), entry('1.1.5')];

  it('shows unreleased notes on dev builds only', () => {
    expect(versions(visibleEntries(entries, 'dev'))).toEqual(['1.1.6-dev', '1.1.5']);
    expect(versions(visibleEntries(entries, 'stable'))).toEqual(['1.1.5']);
  });

  it('hides the unreleased entry while it has no notes', () => {
    expect(versions(visibleEntries([entry('1.1.6-dev', 0, true), entry('1.1.5')], 'dev'))).toEqual(['1.1.5']);
  });
});

describe('groupByMajor', () => {
  it('groups by major version and keeps the order', () => {
    const groups = groupByMajor(['3.0.1-dev', '3.0.0', '2.10.0', '2.9.0', '0.2.0'].map((v) => entry(v)));
    expect(groups.map((g) => [g.major, versions(g.entries)])).toEqual([
      ['3', ['3.0.1-dev', '3.0.0']],
      ['2', ['2.10.0', '2.9.0']],
      ['0', ['0.2.0']],
    ]);
  });
});
