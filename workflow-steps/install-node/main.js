const { platform, homedir } = require('os');
const { execSync, execFileSync } = require('child_process');
const {
  existsSync,
  readFileSync,
  appendFileSync,
  rmSync,
  realpathSync,
} = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const CACHE_BASE_URL = 'http://127.0.0.1:9000';
const LOCKFILES = [
  ['package-lock.json', 'npm'],
  ['yarn.lock', 'yarn'],
  ['pnpm-lock.yaml', 'pnpm'],
  ['pnpm-lock.yml', 'pnpm'],
];

async function main() {
  if (platform === 'win32') {
    throw new Error('Windows is not supported with this reuseable step yet.');
  } else {
    // Allow using inputs or env until we fully switch to inputs
    const nodeVersionInput =
      process.env.NX_CLOUD_INPUT_node_version || process.env.NODE_VERSION;
    const maxRetries = process.env.NX_CLOUD_INPUT_max_retries || 3;

    // set defaults incase they are not set yet
    process.env.NVM_DIR ??= '/home/workflows/.nvm';
    process.env.COREPACK_ENABLE_AUTO_PIN ??= 0;

    const maybeVoltaNodeVersion = getVoltaNodeVersion();
    let nvmRan = true;

    if (nodeVersionInput) {
      await runNvmInstall(nodeVersionInput, maxRetries);
    } else if (isUsingNvm()) {
      // nvm will auto detect version in .nvmrc, no need to pass version
      await runNvmInstall(null, maxRetries);
    } else if (maybeVoltaNodeVersion) {
      await runNvmInstall(maybeVoltaNodeVersion, maxRetries);
    } else {
      nvmRan = false;
      console.warn(
        `No node version specified. You can use the step inputs to define a node version.`,
      );
      console.log(
        `Falling back to the default node version in the base image. ${execSync(
          'node -v',
        )}`,
      );
    }

    await restoreNodeCache(nvmRan);
  }
  function getVoltaNodeVersion() {
    try {
      if (existsSync('package.json')) {
        const packageJsonContents =
          JSON.parse(readFileSync('package.json')) ?? {};

        return packageJsonContents['volta']?.['node'];
      }
    } catch (e) {
      return null;
    }
  }

  function isUsingNvm() {
    try {
      return existsSync('.nvmrc');
    } catch (e) {
      return false;
    }
  }

  async function runNvmInstall(version, maxRetries = 3) {
    // enable nvm and then run the install command with -b to only install pre-build binaries
    // nvm command isn't available since nx agents don't run the bash profile
    const installNodeWithNvm = `. $NVM_DIR/nvm.sh && nvm install -b ${
      version || ''
    } --default`;
    const reenableCorePack = `npm install -g corepack@latest && corepack enable`;
    // install outside of the current directory,
    // otherwise corepack errors if a different package mangager is used than is defined in the workspace
    const reinstallPackageManagers = `cd .. && corepack prepare yarn@1 && corepack prepare pnpm@9`;
    const printVersions = ['node', 'npm', 'yarn', 'pnpm']
      .map((cmd) => `echo "${cmd}: $(${cmd} -v)"`)
      .join(' && ');

    // path will be updated via nvm to include the new node versions,
    const saveEnvVars = `echo "PATH=$PATH\nNVM_DIR=${process.env.NVM_DIR}\nCOREPACK_ENABLE_AUTO_PIN=0" >> $NX_CLOUD_ENV`;
    const run = () =>
      execSync(
        [
          installNodeWithNvm,
          reenableCorePack,
          reinstallPackageManagers,
          printVersions,
          saveEnvVars,
        ].join(' && '),
        {
          stdio: 'inherit',
        },
      );

    let retryCount = 0;

    while (retryCount < maxRetries) {
      try {
        run();
        break;
      } catch (e) {
        retryCount++;

        if (retryCount >= maxRetries) {
          throw new Error(
            `Failed to install node version using nvm ${version || ''}`,
          );
        }

        const delay = Math.max(
          3_000,
          Math.pow(2, retryCount) * Math.random() * 1_250,
        );
        console.log(
          `Installing node failed. Retrying install in ${(delay / 1000).toFixed(
            0,
          )} seconds...`,
        );
        if (process.env.NX_VERBOSE_LOGGING === 'true') {
          console.warn(e);
        }

        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }
}

async function restoreNodeCache(nvmRan, baseUrl = CACHE_BASE_URL) {
  const mode = resolveCacheMode(
    process.env.NX_CLOUD_NODE_CACHE,
    process.env.NX_CLOUD_INPUT_cache,
  );
  if (!mode) return;

  try {
    const home = homedir();
    const workspace = path.join(home, 'workspace');
    const projectDir = path.resolve(
      process.cwd(),
      process.env.NX_WORKING_DIRECTORY || '.',
    );

    const detected = detectPackageManager(projectDir);
    if (!detected) {
      console.log(`Node cache: skipped, no lockfile found in ${projectDir}.`);
      return;
    }
    if (mode !== 'auto' && mode !== detected.pm) {
      console.log(
        `Node cache: skipped, cache is set to ${mode} but ${projectDir} has ${detected.lockfile}.`,
      );
      return;
    }

    const env = {
      ...process.env,
      PATH: (nvmRan && lastEnvFileValue('PATH')) || process.env.PATH,
      COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
    };
    const storeDir = resolveStoreDir(detected.pm, projectDir, env);
    if (!storeDir) return;
    if (
      !isInside(home, storeDir) ||
      [workspace, projectDir].some(
        (p) => p === storeDir || isInside(storeDir, p),
      )
    ) {
      console.warn(
        `Node cache: skipped, ${storeDir} is outside ${home} or contains the workspace.`,
      );
      return;
    }
    for (const [name, value] of Object.entries(process.env)) {
      if (!/^NX_CACHE_STEP_PATHS(_.+)?$/.test(name)) continue;
      let paths;
      try {
        paths = JSON.parse(value);
      } catch (e) {
        continue;
      }
      const cached = (Array.isArray(paths) ? paths : [])
        .filter((p) => typeof p === 'string')
        .map((p) => path.resolve(workspace, p))
        .find((p) => p === storeDir || isInside(p, storeDir));
      if (cached) {
        console.log(
          `Node cache: ${cached} is already cached by an earlier cache step (${name}), leaving it to that step.`,
        );
        return;
      }
    }

    const relPath = path.relative(workspace, storeDir);
    const key = cacheKey(
      detected.pm,
      relPath,
      readFileSync(path.join(projectDir, detected.lockfile)),
    );
    const keys = restoreKeys(
      key,
      process.env.NX_BRANCH,
      process.env.NX_CLOUD_INPUT_cache_base_branch || 'main',
    );

    console.log(`Node cache: restoring ${detected.pm} store ${storeDir}`);
    let hit = false;
    try {
      const response = await callCacheService(baseUrl, 'Restore', { keys });
      hit = response.success === true;
      if (hit) {
        console.log('Found cache entry on: ' + response.key);
      } else {
        console.log(`Cache miss on:\n${keys.map((k) => `- ${k}`).join('\n')}`);
      }
    } catch (e) {
      console.warn(`Node cache: restore failed: ${e.message}`);
      if (existsSync(storeDir)) {
        const real = realpathSync(storeDir);
        const protectedDirs = [workspace, projectDir]
          .filter(existsSync)
          .map((p) => realpathSync(p));
        if (
          isInside(realpathSync(home), real) &&
          !protectedDirs.some((p) => p === real || isInside(real, p))
        ) {
          rmSync(real, { recursive: true, force: true });
        } else {
          console.warn(
            `Node cache: not removing ${storeDir}, it resolves to ${real}.`,
          );
        }
      }
    }

    storeEnvVar('NX_NODE_CACHE_KEY', key);
    storeEnvVar('NX_NODE_CACHE_PATH', relPath);
    storeEnvVar('NX_NODE_CACHE_HIT', String(hit));
  } catch (e) {
    console.warn(`Node cache: skipped, ${e.message}`);
  }
}

function resolveCacheMode(envValue, inputValue) {
  const mode = (envValue || inputValue || '').trim().toLowerCase();
  if (mode === '' || mode === 'false') return null;
  if (['npm', 'pnpm', 'yarn', 'auto'].includes(mode)) return mode;
  console.warn(
    `Node cache: unknown cache value '${mode}', expected npm, pnpm, yarn, auto or false. Caching is off.`,
  );
  return null;
}

function detectPackageManager(dir) {
  for (const [lockfile, pm] of LOCKFILES) {
    if (existsSync(path.join(dir, lockfile))) return { pm, lockfile };
  }
  return null;
}

function resolveStoreDir(pm, cwd, env) {
  const run = (cmd, args) => {
    const lines = execFileSync(cmd, args, {
      cwd,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 60_000,
    })
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (!lines.length) {
      throw new Error(`\`${cmd} ${args.join(' ')}\` printed nothing`);
    }
    return lines[lines.length - 1];
  };
  const runDir = (cmd, args) => path.resolve(cwd, run(cmd, args));

  if (pm === 'npm') {
    return path.join(runDir('npm', ['config', 'get', 'cache']), '_cacache');
  }
  if (pm === 'pnpm') {
    return runDir('pnpm', ['store', 'path']);
  }
  const major = Number(run('yarn', ['--version']).split('.')[0]);
  if (major < 2) {
    return runDir('yarn', ['cache', 'dir']);
  }
  // Yarn 4 defaults to a global cache but still reports the local cacheFolder
  if (run('yarn', ['config', 'get', 'enableGlobalCache']) === 'true') {
    return path.join(
      runDir('yarn', ['config', 'get', 'globalFolder']),
      'cache',
    );
  }
  const cacheFolder = runDir('yarn', ['config', 'get', 'cacheFolder']);
  if (
    isInside(path.join(homedir(), 'workspace'), cacheFolder) &&
    isGitTracked(cacheFolder, cwd)
  ) {
    console.log(`Node cache: skipped, ${cacheFolder} may be committed to git.`);
    return null;
  }
  return cacheFolder;
}

function isGitTracked(dir, cwd) {
  try {
    return (
      execFileSync('git', ['ls-files', '--', dir], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 60_000,
      }).trim() !== ''
    );
  } catch (e) {
    return true;
  }
}

function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return (
    rel !== '' &&
    rel !== '..' &&
    !rel.startsWith('..' + path.sep) &&
    !path.isAbsolute(rel)
  );
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function cacheKey(pm, relPath, lockfileContents) {
  return sha256(
    [
      'pm-store-v1',
      pm,
      `${process.platform}-${process.arch}`,
      relPath,
      sha256(lockfileContents),
    ].join('|'),
  );
}

function restoreKeys(key, branch, baseBranch) {
  return [...new Set([`${branch || ''}-${key}`, `${baseBranch}-${key}`])];
}

function lastEnvFileValue(name) {
  try {
    const line = readFileSync(process.env.NX_CLOUD_ENV, 'utf8')
      .split('\n')
      .filter((l) => l.startsWith(`${name}=`))
      .pop();
    return line && line.slice(name.length + 1);
  } catch (e) {
    return undefined;
  }
}

function storeEnvVar(name, value) {
  try {
    const stepGroupId = (process.env.NX_STEP_GROUP_ID || '').replace(/-/g, '_');
    const envVarName = stepGroupId ? `${name}_${stepGroupId}` : name;
    appendFileSync(process.env.NX_CLOUD_ENV, `${envVarName}=${value}\n`);
  } catch (e) {
    console.log(e);
  }
}

function callCacheService(baseUrl, method, body) {
  return new Promise((resolve, reject) => {
    const heartbeat = setInterval(
      () => console.log(`Node cache: still waiting for ${method}...`),
      30_000,
    );
    const done = (fn, value) => {
      clearInterval(heartbeat);
      fn(value);
    };
    const data = JSON.stringify(body);
    const req = http.request(
      `${baseUrl}/nrwl.grpc.CacheService/${method}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'Content-Length': Buffer.byteLength(data),
        },
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (text += chunk));
        res.on('error', (e) => done(reject, e));
        res.on('close', () =>
          done(
            reject,
            new Error('connection closed before the response finished'),
          ),
        );
        res.on('end', () => {
          if (res.statusCode !== 200) {
            return done(reject, new Error(`HTTP ${res.statusCode} ${text}`));
          }
          try {
            done(resolve, JSON.parse(text || '{}'));
          } catch (e) {
            done(reject, e);
          }
        });
      },
    );
    req.on('error', (e) => done(reject, e));
    req.end(data);
  });
}

if (require.main === module) {
  main();
}

module.exports = {
  restoreNodeCache,
  resolveCacheMode,
  detectPackageManager,
  isInside,
  cacheKey,
  restoreKeys,
  lastEnvFileValue,
  callCacheService,
};
