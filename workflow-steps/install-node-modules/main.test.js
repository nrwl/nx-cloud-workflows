const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { test } = require('node:test');
const { parse } = require('yaml');

const required = 'install-node-modules';
const optional = 'install-node-modules-if-present';
const browsers = 'install-browsers';

function fixture(
  t,
  locks,
  { subdir = '.', packageManager, bun = '1.3.14', startInProject = false } = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'installer-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, subdir);
  const bin = join(root, 'bin');
  const log = join(root, 'calls');
  const envFile = join(root, 'env');
  mkdirSync(bin);
  mkdirSync(project, { recursive: true });
  writeFileSync(log, '');
  for (const lock of locks) writeFileSync(join(project, lock), '');
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify({
      packageManager,
      devDependencies: { '@playwright/test': '1', cypress: '1' },
    }),
  );

  // Use an isolated PATH so tests do not depend on tools installed on the host.
  symlinkSync('/bin/sh', join(bin, 'sh'));
  function stub(name, body = '') {
    writeFileSync(
      join(bin, name),
      '#!/bin/sh\n' + body + '\necho "' + name + ' $*" >> "$LOG"\n',
      { mode: 0o755 },
    );
  }
  for (const name of ['npx', 'pnpm']) stub(name);
  stub('yarn', 'if [ "$1" = --version ]; then echo 4.0.0; exit 0; fi');
  stub(
    'npm',
    'if [ "$1" = install ]; then /bin/mkdir -p "$4/bin"; /bin/cp "$TOOLS/bun-stub" "$4/bin/bun"; fi',
  );
  stub('bun-stub', 'if [ "$1" = --version ]; then echo 1.3.14; exit 0; fi');
  if (bun)
    stub('bun', 'if [ "$1" = --version ]; then echo ' + bun + '; exit 0; fi');

  function run(step, extraEnv = {}) {
    const { definition } = parse(
      readFileSync(join(__dirname, '..', step, 'main.yaml'), 'utf8'),
    );
    // The executor downloads the Node script into a temporary file.
    const script = join(root, 'step.js');
    copyFileSync(resolve(__dirname, '../..', definition.main), script);
    const result = spawnSync(process.execPath, [script], {
      cwd: startInProject ? project : root,
      encoding: 'utf8',
      env: {
        PATH: bin,
        TOOLS: bin,
        LOG: log,
        TMPDIR: root,
        NX_CLOUD_ENV: envFile,
        NX_CLOUD_INPUT_max_retries: '1',
        NX_WORKING_DIRECTORY: subdir,
        ...(startInProject ? { NX_CLOUD_REPOSITORY_DIR: root } : {}),
        ...extraEnv,
      },
    });
    return {
      ...result,
      calls: readFileSync(log, 'utf8').trim().split('\n').filter(Boolean),
      path: existsSync(envFile)
        ? readFileSync(envFile, 'utf8')
            .trim()
            .replace(/^PATH=/, '')
        : bin,
    };
  }
  return run;
}

for (const step of [required, optional]) {
  for (const lock of ['bun.lock', 'bun.lockb']) {
    test(
      step + ' installs ' + lock + ' in the workspace with the matching Bun',
      (t) => {
        const run = fixture(t, [lock], {
          subdir: 'nested',
          packageManager: 'bun@1.3.14',
        });
        const result = run(step);
        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(result.calls, ['bun install --frozen-lockfile']);
        const next = run(browsers);
        assert.equal(next.status, 0, next.stderr);
        assert.deepEqual(next.calls.slice(1), [
          'bun x --no-install playwright install',
          'bun x --no-install cypress install',
        ]);
      },
    );

    test(
      step +
        ' provisions missing Bun for ' +
        lock +
        ' and subsequent browser installs',
      (t) => {
        const run = fixture(t, [lock], { bun: null });
        const result = run(step);
        assert.equal(result.status, 0, result.stderr);
        assert.match(
          result.calls[0],
          /^npm install --global --prefix .+ --allow-scripts=bun bun$/,
        );
        assert.equal(result.calls[1], 'bun-stub install --frozen-lockfile');
        const next = run(browsers, { PATH: result.path });
        assert.equal(next.status, 0, next.stderr);
        assert.deepEqual(next.calls.slice(2), [
          'bun-stub x --no-install playwright install',
          'bun-stub x --no-install cypress install',
        ]);
      },
    );
  }

  test(
    step + ' respects a working directory already set by the executor',
    (t) => {
      const run = fixture(t, ['bun.lock'], {
        subdir: 'nested',
        startInProject: true,
      });
      const result = run(step);
      assert.equal(result.status, 0, result.stderr);
      const next = run(browsers);
      assert.equal(next.status, 0, next.stderr);
      assert.deepEqual(next.calls, [
        'bun install --frozen-lockfile',
        'bun x --no-install playwright install',
        'bun x --no-install cypress install',
      ]);
    },
  );

  test(
    step + ' honors an exact Bun version when a different version is installed',
    (t) => {
      const result = fixture(t, ['bun.lock'], {
        packageManager: 'bun@1.3.14',
        bun: '1.2.0',
      })(step);
      assert.equal(result.status, 0, result.stderr);
      assert.match(
        result.calls[0],
        /^npm install --global --prefix .+ --allow-scripts=bun bun@1\.3\.14$/,
      );
      assert.equal(result.calls[1], 'bun-stub install --frozen-lockfile');
    },
  );

  test(
    step + ' rejects invalid package manager versions before bootstrapping',
    (t) => {
      const result = fixture(t, ['bun.lock'], {
        packageManager: 'bun@1.3.14 --extra',
        bun: null,
      })(step);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /exact Bun version/);
      assert.deepEqual(result.calls, []);
    },
  );

  test(step + ' preserves no-lock behavior', (t) => {
    const result = fixture(t, [])(step);
    assert.equal(result.status, step === required ? 1 : 0);
    assert.match(
      result.stdout + result.stderr,
      step === required ? /Could not find lock file/ : /Skipping/,
    );
    assert.deepEqual(result.calls, []);
  });
}

for (const [lock, install, runner] of [
  ['package-lock.json', 'npm ci --legacy-peer-deps', 'npx'],
  ['yarn.lock', 'yarn install --immutable', 'yarn'],
  ['pnpm-lock.yaml', 'pnpm install --frozen-lockfile', 'pnpm exec'],
  ['pnpm-lock.yml', 'pnpm install --frozen-lockfile', 'pnpm exec'],
]) {
  test(lock + ' still takes precedence over Bun', (t) => {
    const run = fixture(t, [lock, 'bun.lock', 'bun.lockb']);
    for (const step of [required, optional, browsers]) {
      const result = run(step);
      assert.equal(result.status, 0, result.stderr);
      if (step === browsers) {
        assert.deepEqual(result.calls, [
          install,
          install,
          runner + ' playwright install',
          runner + ' cypress install',
        ]);
      }
    }
  });
}
