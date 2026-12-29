import { expect, test } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

test.each([
  ['sha1', 'commit'],
  ['sha1', 'refs/heads/main'],
  ['sha256', 'commit'],
  ['sha256', 'uppercase'],
])('shallow checkout of a %s repository by %s', (format, target) => {
  const root = mkdtempSync(join(tmpdir(), 'nx-checkout-'));
  const source = join(root, 'source');
  const dest = join(root, 'checkout');
  // Isolate git config, including the step's global safe.directory entry.
  const env = {
    PATH: process.env.PATH,
    HOME: root,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_DEFAULT_HASH: 'sha1',
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();

  try {
    git(root, 'init', '-b', 'main', '--object-format=' + format, source);
    for (const message of ['base', 'head']) {
      git(
        source,
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        'commit',
        '--allow-empty',
        '-m',
        message,
      );
    }
    const commit = git(source, 'rev-parse', 'HEAD');
    mkdirSync(dest);
    execFileSync(process.execPath, [join(__dirname, 'output/main.js')], {
      cwd: dest,
      env: {
        ...env,
        GIT_REPOSITORY_URL: pathToFileURL(source).href,
        NX_BRANCH: 'main',
        NX_COMMIT_SHA:
          target === 'commit'
            ? commit
            : target === 'uppercase'
              ? commit.toUpperCase()
              : target,
        NX_CLOUD_ENV: join(root, 'cloud-env'),
      },
      stdio: 'pipe',
    });

    expect(git(dest, 'rev-parse', 'HEAD')).toBe(commit);
    expect(git(dest, 'rev-parse', '--show-object-format')).toBe(format);
    expect(git(dest, 'rev-parse', '--is-shallow-repository')).toBe('true');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
