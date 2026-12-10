// os.homedir() reads the real environment, not jest's process.env
jest.mock('os', () => ({
  ...jest.requireActual('os'),
  homedir: () => process.env.HOME,
}));

const { execFileSync } = require('child_process');
const { EventEmitter } = require('events');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const {
  restoreNodeCache,
  resolveCacheMode,
  detectPackageManager,
  isInside,
  cacheKey,
  restoreKeys,
  lastEnvFileValue,
  callCacheService,
} = require('./main');

function startServer(respond) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      requests.push({ url: req.url, headers: req.headers, body });
      const [status, payload] = respond(req.url, JSON.parse(body));
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        requests,
        close: () => new Promise((r) => server.close(r)),
      }),
    ),
  );
}

describe('resolveCacheMode', () => {
  beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  it('is off by default', () => {
    expect(resolveCacheMode(undefined, undefined)).toBeNull();
    expect(resolveCacheMode('', '')).toBeNull();
  });

  it('lets the env var override the input', () => {
    expect(resolveCacheMode('pnpm', 'npm')).toBe('pnpm');
    expect(resolveCacheMode('false', 'npm')).toBeNull();
    expect(resolveCacheMode(undefined, 'Auto')).toBe('auto');
  });

  it('turns caching off for unknown values', () => {
    expect(resolveCacheMode('bun', undefined)).toBeNull();
    expect(console.warn).toHaveBeenCalled();
  });
});

describe('detectPackageManager', () => {
  it('follows the install-node-modules lockfile order', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'install-node-'));
    expect(detectPackageManager(dir)).toBeNull();
    fs.writeFileSync(path.join(dir, 'pnpm-lock.yml'), '');
    expect(detectPackageManager(dir)).toEqual({
      pm: 'pnpm',
      lockfile: 'pnpm-lock.yml',
    });
    fs.writeFileSync(path.join(dir, 'yarn.lock'), '');
    expect(detectPackageManager(dir).pm).toBe('yarn');
    fs.writeFileSync(path.join(dir, 'package-lock.json'), '');
    expect(detectPackageManager(dir).pm).toBe('npm');
  });
});

describe('path guards', () => {
  const home = '/home/workflows';

  it('isInside only accepts strict descendants', () => {
    expect(isInside(home, '/home/workflows/.npm/_cacache')).toBe(true);
    expect(isInside(home, home)).toBe(false);
    expect(isInside(home, '/home/other/.npm')).toBe(false);
    expect(isInside(home, '/home/workflows/..foo')).toBe(true);
  });
});

describe('cacheKey and restoreKeys', () => {
  it('changes with the package manager, path and lockfile', () => {
    const key = cacheKey('npm', '../.npm/_cacache', 'lock');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(cacheKey('npm', '../.npm/_cacache', 'lock')).toBe(key);
    expect(cacheKey('pnpm', '../.npm/_cacache', 'lock')).not.toBe(key);
    expect(cacheKey('npm', '../.cache/npm', 'lock')).not.toBe(key);
    expect(cacheKey('npm', '../.npm/_cacache', 'lock2')).not.toBe(key);
  });

  it('tries the current branch, then the base branch', () => {
    expect(restoreKeys('k', 'feat', 'main')).toEqual(['feat-k', 'main-k']);
    expect(restoreKeys('k', 'main', 'main')).toEqual(['main-k']);
    expect(restoreKeys('k', undefined, 'main')).toEqual(['-k', 'main-k']);
  });
});

describe('lastEnvFileValue', () => {
  it('returns the last value written for a key', () => {
    const file = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), 'install-node-')),
      'env',
    );
    fs.writeFileSync(file, 'PATH=/a\nNVM_DIR=/nvm\nPATH=/b:/a\n');
    process.env.NX_CLOUD_ENV = file;
    expect(lastEnvFileValue('PATH')).toBe('/b:/a');
    expect(lastEnvFileValue('MISSING')).toBeUndefined();
  });
});

describe('callCacheService', () => {
  it('sends a Connect JSON request', async () => {
    const server = await startServer(() => [200, {}]);
    try {
      expect(
        await callCacheService(server.url, 'Restore', { keys: ['a'] }),
      ).toEqual({});
      expect(server.requests[0].url).toBe('/nrwl.grpc.CacheService/Restore');
      expect(server.requests[0].headers['content-type']).toBe(
        'application/json',
      );
      expect(server.requests[0].headers['connect-protocol-version']).toBe('1');
      expect(JSON.parse(server.requests[0].body)).toEqual({ keys: ['a'] });
    } finally {
      await server.close();
    }
  });

  it('rejects on a Connect error', async () => {
    const server = await startServer(() => [
      500,
      { code: 'unknown', message: 'restoring cache: boom' },
    ]);
    try {
      await expect(
        callCacheService(server.url, 'Restore', { keys: ['a'] }),
      ).rejects.toThrow('HTTP 500 {"code":"unknown"');
    } finally {
      await server.close();
    }
  });

  it('rejects when the connection drops mid-response like on Node 14', async () => {
    jest.spyOn(http, 'request').mockImplementation((url, options, onRes) => {
      const req = new EventEmitter();
      req.end = () => {
        const res = Object.assign(new EventEmitter(), {
          statusCode: 200,
          setEncoding: () => {},
        });
        onRes(res);
        res.emit('data', '{"succ');
        res.emit('aborted');
        res.emit('close');
      };
      return req;
    });
    try {
      await expect(
        callCacheService('http://127.0.0.1:1', 'Restore', { keys: ['a'] }),
      ).rejects.toThrow('connection closed before the response finished');
    } finally {
      jest.restoreAllMocks();
    }
  });
});

describe('restoreNodeCache', () => {
  const originalCwd = process.cwd();
  const originalEnv = { ...process.env };
  let home, workspace, envFile, logs;

  beforeEach(() => {
    home = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'install-node-home-')),
    );
    workspace = path.join(home, 'workspace');
    fs.mkdirSync(workspace);
    fs.writeFileSync(path.join(workspace, 'package-lock.json'), '{}');
    envFile = path.join(home, 'nx-cloud-env');
    fs.writeFileSync(envFile, '');
    process.chdir(workspace);
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('NX_')) delete process.env[key];
    }
    Object.assign(process.env, {
      HOME: home,
      NX_CLOUD_ENV: envFile,
      NX_BRANCH: 'feat',
      NX_STEP_GROUP_ID: 'install-node',
      npm_config_cache: path.join(home, '.npm'),
    });
    logs = [];
    for (const method of ['log', 'warn', 'error']) {
      jest
        .spyOn(console, method)
        .mockImplementation((...args) => logs.push(args.join(' ')));
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.chdir(originalCwd);
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    Object.assign(process.env, originalEnv);
  });

  it('does nothing when caching is off', async () => {
    const server = await startServer(() => [200, {}]);
    try {
      await restoreNodeCache(false, server.url);
      process.env.NX_CLOUD_INPUT_cache = 'npm';
      process.env.NX_CLOUD_NODE_CACHE = 'false';
      await restoreNodeCache(false, server.url);
    } finally {
      await server.close();
    }
    expect(server.requests).toEqual([]);
    expect(logs).toEqual([]);
    expect(fs.readFileSync(envFile, 'utf8')).toBe('');
  });

  it('skips when the lockfile does not match the cache input', async () => {
    process.env.NX_CLOUD_INPUT_cache = 'pnpm';
    const server = await startServer(() => [200, {}]);
    try {
      await restoreNodeCache(false, server.url);
    } finally {
      await server.close();
    }
    expect(server.requests).toEqual([]);
    expect(fs.readFileSync(envFile, 'utf8')).toBe('');
  });

  it('restores the npm cache and hands the miss to the post step', async () => {
    process.env.NX_CLOUD_INPUT_cache = 'auto';
    process.env.NX_CLOUD_INPUT_cache_base_branch = 'develop';
    const server = await startServer(() => [200, {}]);
    try {
      await restoreNodeCache(false, server.url);
    } finally {
      await server.close();
    }
    const key = cacheKey('npm', '../.npm/_cacache', '{}');
    expect(JSON.parse(server.requests[0].body)).toEqual({
      keys: [`feat-${key}`, `develop-${key}`],
    });
    expect(fs.readFileSync(envFile, 'utf8')).toBe(
      `NX_NODE_CACHE_KEY_install_node=${key}\n` +
        `NX_NODE_CACHE_PATH_install_node=../.npm/_cacache\n` +
        `NX_NODE_CACHE_HIT_install_node=false\n`,
    );
  });

  it('asks the package manager on the PATH nvm wrote to NX_CLOUD_ENV', async () => {
    process.env.NX_CLOUD_NODE_CACHE = 'npm';
    const bin = path.join(home, 'nvm-bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(
      path.join(bin, 'npm'),
      `#!/bin/sh\necho "npm warn something"\necho "${home}/nvm-npm-cache"\n`,
      { mode: 0o755 },
    );
    fs.writeFileSync(envFile, `PATH=${bin}:${process.env.PATH}\n`);
    const server = await startServer(() => [200, {}]);
    try {
      await restoreNodeCache(true, server.url);
    } finally {
      await server.close();
    }
    expect(fs.readFileSync(envFile, 'utf8')).toContain(
      'NX_NODE_CACHE_PATH_install_node=../nvm-npm-cache/_cacache\n',
    );
  });

  it('records a hit', async () => {
    process.env.NX_CLOUD_NODE_CACHE = 'npm';
    const server = await startServer(() => [
      200,
      { success: true, key: 'main-x' },
    ]);
    try {
      await restoreNodeCache(false, server.url);
    } finally {
      await server.close();
    }
    expect(logs).toContain('Found cache entry on: main-x');
    expect(fs.readFileSync(envFile, 'utf8')).toContain(
      'NX_NODE_CACHE_HIT_install_node=true\n',
    );
  });

  it('removes a partly restored store when the restore fails', async () => {
    process.env.NX_CLOUD_NODE_CACHE = 'npm';
    const store = path.join(home, '.npm', '_cacache');
    fs.mkdirSync(store, { recursive: true });
    fs.writeFileSync(path.join(store, 'partial'), '');
    const server = await startServer(() => [
      500,
      { code: 'unknown', message: 'boom' },
    ]);
    try {
      await restoreNodeCache(false, server.url);
    } finally {
      await server.close();
    }
    expect(fs.existsSync(store)).toBe(false);
    expect(fs.existsSync(path.join(home, '.npm'))).toBe(true);
    expect(fs.readFileSync(envFile, 'utf8')).toContain(
      'NX_NODE_CACHE_HIT_install_node=false\n',
    );
  });

  it('only warns when the cache service is down', async () => {
    process.env.NX_CLOUD_NODE_CACHE = 'npm';
    const server = await startServer(() => [200, {}]);
    await server.close();
    await expect(restoreNodeCache(false, server.url)).resolves.toBeUndefined();
    expect(logs.some((l) => l.includes('restore failed'))).toBe(true);
  });

  it('skips a store outside $HOME', async () => {
    process.env.NX_CLOUD_NODE_CACHE = 'npm';
    process.env.npm_config_cache = path.join(os.tmpdir(), 'elsewhere');
    const server = await startServer(() => [200, {}]);
    try {
      await restoreNodeCache(false, server.url);
    } finally {
      await server.close();
    }
    expect(server.requests).toEqual([]);
    expect(fs.readFileSync(envFile, 'utf8')).toBe('');
  });

  it('skips when the working directory does not exist', async () => {
    process.env.NX_CLOUD_INPUT_cache = 'auto';
    process.env.NX_WORKING_DIRECTORY = 'apps/web';
    const server = await startServer(() => [200, {}]);
    try {
      await restoreNodeCache(false, server.url);
    } finally {
      await server.close();
    }
    expect(server.requests).toEqual([]);
    expect(fs.readFileSync(envFile, 'utf8')).toBe('');
    expect(logs).toContain(
      'Node cache: skipped, no lockfile found in ' +
        path.join(workspace, 'apps/web') +
        '.',
    );
  });

  it.each([
    [
      'a parent of',
      'NX_CACHE_STEP_PATHS_cache_npm',
      ['node_modules', '../.npm'],
    ],
    ['exactly', 'NX_CACHE_STEP_PATHS', ['../.npm/_cacache']],
  ])(
    'leaves a store to an earlier cache step that caches %s it',
    async (_, name, paths) => {
      process.env.NX_CLOUD_NODE_CACHE = 'npm';
      process.env[name] = JSON.stringify(paths);
      const store = path.join(home, '.npm', '_cacache');
      fs.mkdirSync(store, { recursive: true });
      fs.writeFileSync(path.join(store, 'partial'), '');
      const server = await startServer(() => [
        500,
        { code: 'unknown', message: 'boom' },
      ]);
      try {
        await restoreNodeCache(false, server.url);
      } finally {
        await server.close();
      }
      expect(server.requests).toEqual([]);
      expect(fs.existsSync(path.join(store, 'partial'))).toBe(true);
      expect(fs.readFileSync(envFile, 'utf8')).toBe('');
      expect(logs).toContain(
        `Node cache: ${path.resolve(workspace, paths[paths.length - 1])} is already cached by an earlier cache step (${name}), leaving it to that step.`,
      );
    },
  );

  it('leaves the pnpm store to an earlier cache step that caches its parent', async () => {
    process.env.NX_CLOUD_NODE_CACHE = 'pnpm';
    process.env.NX_CACHE_STEP_PATHS_cache = JSON.stringify([
      '../.local/share/pnpm/store',
    ]);
    fs.rmSync(path.join(workspace, 'package-lock.json'));
    fs.writeFileSync(path.join(workspace, 'pnpm-lock.yaml'), '');
    stubOnNvmPath(
      'pnpm',
      `echo "${path.join(home, '.local/share/pnpm/store/v10')}"`,
    );
    const server = await startServer(() => [200, {}]);
    try {
      await restoreNodeCache(true, server.url);
    } finally {
      await server.close();
    }
    expect(server.requests).toEqual([]);
    expect(fs.readFileSync(envFile, 'utf8')).not.toContain('NX_NODE_CACHE_');
  });

  it.each([
    ['caches a sibling of the store', JSON.stringify(['../.npm/_npx'])],
    [
      'caches a folder inside the store',
      JSON.stringify(['../.npm/_cacache/tmp']),
    ],
    ['caches an unrelated folder', JSON.stringify(['node_modules'])],
    ['wrote malformed paths', 'not json'],
  ])(
    'still caches the store when an earlier cache step %s',
    async (_, value) => {
      process.env.NX_CLOUD_NODE_CACHE = 'npm';
      process.env.NX_CACHE_STEP_PATHS_cache = value;
      const server = await startServer(() => [200, {}]);
      try {
        await restoreNodeCache(false, server.url);
      } finally {
        await server.close();
      }
      expect(server.requests).toHaveLength(1);
      expect(fs.readFileSync(envFile, 'utf8')).toContain(
        'NX_NODE_CACHE_HIT_install_node=false\n',
      );
    },
  );

  function stubOnNvmPath(name, script) {
    const bin = path.join(home, 'nvm-bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${script}\n`, {
      mode: 0o755,
    });
    fs.writeFileSync(envFile, `PATH=${bin}:${process.env.PATH}\n`);
  }

  function setUpYarnCacheFolder(cacheFolder) {
    process.env.NX_CLOUD_NODE_CACHE = 'yarn';
    fs.rmSync(path.join(workspace, 'package-lock.json'));
    fs.writeFileSync(path.join(workspace, 'yarn.lock'), '');
    fs.mkdirSync(cacheFolder, { recursive: true });
    fs.writeFileSync(path.join(cacheFolder, 'pkg.zip'), '');
    stubOnNvmPath(
      'yarn',
      `case "$*" in
  --version) echo 4.1.0 ;;
  "config get enableGlobalCache") echo false ;;
  "config get cacheFolder") echo "${cacheFolder}" ;;
esac`,
    );
  }

  it.each([
    ['caches a yarn cacheFolder outside the repo', '.yarn-cache', false, 1],
    ['caches an untracked yarn cacheFolder', 'workspace/.yarn/cache', false, 1],
    ['skips a tracked yarn cacheFolder', 'workspace/.yarn/cache', true, 0],
  ])('%s', async (_, folder, tracked, restores) => {
    execFileSync('git', ['init', '-q'], { cwd: workspace, stdio: 'ignore' });
    setUpYarnCacheFolder(path.join(home, folder));
    if (tracked) execFileSync('git', ['add', '.'], { cwd: workspace });
    const server = await startServer(() => [200, {}]);
    try {
      await restoreNodeCache(true, server.url);
    } finally {
      await server.close();
    }
    expect(server.requests).toHaveLength(restores);
  });

  it('skips a yarn cacheFolder it cannot check with git', async () => {
    process.env.GIT_CEILING_DIRECTORIES = home;
    const cacheFolder = path.join(workspace, '.yarn', 'cache');
    setUpYarnCacheFolder(cacheFolder);
    const server = await startServer(() => [
      500,
      { code: 'unknown', message: 'boom' },
    ]);
    try {
      await restoreNodeCache(true, server.url);
    } finally {
      await server.close();
    }
    expect(server.requests).toEqual([]);
    expect(fs.existsSync(path.join(cacheFolder, 'pkg.zip'))).toBe(true);
    expect(fs.readFileSync(envFile, 'utf8')).not.toContain('NX_NODE_CACHE_');
  });

  it.each([
    ['is the workspace', '.', '.'],
    ['contains the working directory', 'apps/web', 'apps'],
  ])('skips a store that %s', async (_, workingDirectory, store) => {
    process.env.NX_CLOUD_NODE_CACHE = 'pnpm';
    process.env.NX_WORKING_DIRECTORY = workingDirectory;
    const projectDir = path.join(workspace, workingDirectory);
    const lockfile = path.join(projectDir, 'pnpm-lock.yaml');
    fs.rmSync(path.join(workspace, 'package-lock.json'));
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(lockfile, '');
    stubOnNvmPath('pnpm', `echo "${path.join(workspace, store)}"`);
    const server = await startServer(() => [
      500,
      { code: 'unknown', message: 'boom' },
    ]);
    try {
      await restoreNodeCache(true, server.url);
    } finally {
      await server.close();
    }
    expect(server.requests).toEqual([]);
    expect(fs.existsSync(lockfile)).toBe(true);
    expect(logs.some((l) => l.includes('contains the workspace'))).toBe(true);
  });

  it('does not remove a store that resolves to the workspace through a symlink', async () => {
    process.env.NX_CLOUD_NODE_CACHE = 'pnpm';
    const lockfile = path.join(workspace, 'pnpm-lock.yaml');
    fs.rmSync(path.join(workspace, 'package-lock.json'));
    fs.writeFileSync(lockfile, '');
    fs.symlinkSync('..', path.join(workspace, 'up'));
    stubOnNvmPath('pnpm', `echo "${path.join(workspace, 'up', 'workspace')}"`);
    const server = await startServer(() => [
      500,
      { code: 'unknown', message: 'boom' },
    ]);
    try {
      await restoreNodeCache(true, server.url);
    } finally {
      await server.close();
    }
    expect(server.requests).toHaveLength(1);
    expect(fs.existsSync(lockfile)).toBe(true);
    expect(logs).toContain(
      `Node cache: not removing ${path.join(workspace, 'up', 'workspace')}, it resolves to ${workspace}.`,
    );
  });
});
