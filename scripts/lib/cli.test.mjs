// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseFlags, runCli } from './cli.mjs';

describe('parseFlags', () => {
  const options = { switches: ['dry-run'], values: ['codename'] };

  it('keeps a word after a switch as a positional', () => {
    expect(parseFlags(['--dry-run', 'minor', '--codename', '- Dash -'], options)).toEqual({
      flags: { 'dry-run': true, codename: '- Dash -' },
      positionals: ['minor'],
    });
  });

  it.each([
    [['--dryrun'], 'Unknown option: --dryrun'],
    [['-dry-run'], 'Unknown option: -dry-run'],
    [['--codename'], '--codename needs a value.'],
    [['--codename', '--dry-run'], '--codename needs a value.'],
  ])('refuses %j', (argv, message) => {
    expect(() => parseFlags(argv, options)).toThrow(message);
  });
});

describe('runCli', () => {
  const run = vi.fn();
  const cli = { commands: { go: { switches: ['fast'], run } }, usage: 'Usage: …' };

  beforeEach(() => {
    for (const method of ['log', 'error']) vi.spyOn(console, method).mockImplementation(() => {});
  });

  afterEach(() => {
    process.exitCode = undefined;
    vi.restoreAllMocks();
    run.mockReset();
  });

  it.each([
    ['a command', { argv: ['go', '--fast', 'now'] }],
    ['the fallback', { argv: ['--fast'], fallback: 'go' }],
  ])('runs %s with its flags', (_case, options) => {
    runCli({ ...cli, ...options });
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ flags: { fast: true } }));
    expect(process.exitCode).toBeUndefined();
  });

  it.each([
    ['no command', [], 2],
    ['an unknown command', ['toString'], 2],
    ['a wrong flag', ['go', '--nope'], 1],
    ['--help', ['--help'], undefined],
  ])('sets the exit code for %s', (_case, argv, exitCode) => {
    runCli({ ...cli, argv });
    expect(run).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(exitCode);
  });

  it('exits with 1 when a command fails', () => {
    run.mockReturnValue(false);
    runCli({ ...cli, argv: ['go'] });
    expect(process.exitCode).toBe(1);

    run.mockImplementation(() => {
      throw new Error('broken');
    });
    runCli({ ...cli, argv: ['go'] });
    expect(console.error).toHaveBeenCalledWith('❌ broken');
  });
});
