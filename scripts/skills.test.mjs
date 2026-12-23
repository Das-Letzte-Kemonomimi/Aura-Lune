// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkSkills, discoverAuthored, expectedSkills, linkAuthored } from './skills.mjs';

let root;

const write = (rel, content) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};
const skillMd = (name) => `---\nname: ${name}\ndescription: test skill\n---\n# ${name}\n`;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-test-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('discoverAuthored', () => {
  it('finds canonical skills under skills/<area>/<name> and ignores folders without SKILL.md', () => {
    write('skills/system/release/SKILL.md', skillMd('release'));
    write('skills/notes/README.md', 'not a skill');
    expect(discoverAuthored(root)).toEqual([
      { name: 'release', area: 'system', dir: 'skills/system/release' },
    ]);
  });
});

describe('expectedSkills', () => {
  it('merges locked and authored skills sorted and rejects name clashes', () => {
    expect(expectedSkills({ 'rust-best-practices': {} }, [{ name: 'release' }])).toEqual([
      'release',
      'rust-best-practices',
    ]);
    expect(() => expectedSkills({ release: {} }, [{ name: 'release' }])).toThrow(/both authored/);
  });
});

describe('linkAuthored + checkSkills', () => {
  const setup = () => {
    write('skills/audio/audio-dsp-change/SKILL.md', skillMd('audio-dsp-change'));
    write('skills-lock.json', JSON.stringify({ version: 2, skills: { 'tauri-v2': {} } }));
    write('.agents/skills/tauri-v2/SKILL.md', skillMd('tauri-v2'));
    fs.mkdirSync(path.join(root, '.claude/skills'), { recursive: true });
    // Windows lets every account create a junction, but not a symlink. Other systems ignore the type.
    fs.symlinkSync('../../.agents/skills/tauri-v2', path.join(root, '.claude/skills/tauri-v2'), 'junction');
  };

  /** Where a link points: relative on Linux, absolute for a Windows junction. */
  const linkTarget = (link) => {
    const full = path.join(root, link);
    return path.resolve(path.dirname(full), fs.readlinkSync(full));
  };

  it('links repo base skills for Antigravity and Claude Code and passes the check', () => {
    setup();
    linkAuthored(root, discoverAuthored(root));
    expect(linkTarget('.agents/skills/audio-dsp-change')).toBe(path.join(root, 'skills/audio/audio-dsp-change'));
    expect(linkTarget('.claude/skills/audio-dsp-change')).toBe(path.join(root, '.agents/skills/audio-dsp-change'));
    const isAbsolute = path.isAbsolute(fs.readlinkSync(path.join(root, '.agents/skills/audio-dsp-change')));
    expect(isAbsolute).toBe(process.platform === 'win32');
    expect(fs.readFileSync(path.join(root, '.claude/skills/audio-dsp-change/SKILL.md'), 'utf8')).toContain(
      'name: audio-dsp-change',
    );
    const result = checkSkills(root);
    expect(result.missing).toEqual([]);
    expect(result.problems).toEqual([]);
    expect(result.authoredCount).toBe(1);
    expect(result.lockCount).toBe(1);
  });

  it('is idempotent', () => {
    setup();
    linkAuthored(root, discoverAuthored(root));
    expect(() => linkAuthored(root, discoverAuthored(root))).not.toThrow();
  });

  it('reports every missing entry for both agents', () => {
    setup();
    const { missing } = checkSkills(root);
    expect(missing).toEqual(['.agents/skills/audio-dsp-change', '.claude/skills/audio-dsp-change']);
  });

  it('refuses to replace a real directory with a symlink', () => {
    setup();
    write('.agents/skills/audio-dsp-change/SKILL.md', skillMd('audio-dsp-change'));
    expect(() => linkAuthored(root, discoverAuthored(root))).toThrow(/not a symlink/);
  });

  it('removes dangling or retired base skill symlinks while preserving locked external skills', () => {
    setup();
    linkAuthored(root, discoverAuthored(root));
    fs.rmSync(path.join(root, 'skills/audio/audio-dsp-change'), { recursive: true });
    linkAuthored(root, discoverAuthored(root));

    expect(fs.lstatSync(path.join(root, '.agents/skills/audio-dsp-change'), { throwIfNoEntry: false })).toBeUndefined();
    expect(fs.lstatSync(path.join(root, '.claude/skills/audio-dsp-change'), { throwIfNoEntry: false })).toBeUndefined();
    expect(fs.existsSync(path.join(root, '.claude/skills/tauri-v2/SKILL.md'))).toBe(true);
  });

  it('flags a frontmatter name that differs from the folder name', () => {
    setup();
    write('skills/audio/audio-dsp-change/SKILL.md', skillMd('other-name'));
    linkAuthored(root, discoverAuthored(root));
    expect(checkSkills(root).problems[0]).toMatch(/declares name "other-name"/);
  });

  it('lists unmanaged skills as extra without failing', () => {
    setup();
    linkAuthored(root, discoverAuthored(root));
    write('.agents/skills/stray/SKILL.md', skillMd('stray'));
    const result = checkSkills(root);
    expect(result.extra).toEqual(['.agents/skills/stray']);
    expect(result.missing).toEqual([]);
  });
});
