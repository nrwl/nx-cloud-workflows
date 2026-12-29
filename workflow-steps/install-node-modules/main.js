const { execFileSync, execSync } = require('child_process');
const {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} = require('fs');
const { tmpdir } = require('os');
const { delimiter, join, resolve } = require('path');

const bunInstall = 'bun install --frozen-lockfile';

async function main() {
  const workingDirectory = process.env.NX_WORKING_DIRECTORY;
  if (workingDirectory) {
    console.log(`Changing to working directory: ${workingDirectory}`);
    // A step with an explicit working directory may already be running there.
    process.chdir(
      resolve(process.env.NX_CLOUD_REPOSITORY_DIR || '.', workingDirectory),
    );
  }

  const command = getInstallCommand();

  if (command) {
    console.log(`Installing dependencies using ${command.split(' ')[0]}`);
    console.log(`  Running command: ${command}\n`);

    const maxRetries = Number(process.env.NX_CLOUD_INPUT_max_retries) || 3;
    await runCommandWithRetries(command, maxRetries);
  } else {
    throw new Error(
      'Could not find lock file. Please ensure you have a lock file before running this command.',
    );
  }
}

/**
 * Retry the command up to maxRetries times
 * @param {string} command
 * @param {number} maxRetries
 */
async function runCommandWithRetries(command, maxRetries) {
  const bunVersion = command === bunInstall ? getBunVersion() : undefined;
  let retryCount = 0;

  while (retryCount < maxRetries) {
    try {
      if (command === bunInstall) ensureBun(bunVersion);
      execSync(command, { stdio: 'inherit' });
      patchJest();
      console.log('Installed dependencies successfully!');
      break;
    } catch (e) {
      retryCount++;

      if (retryCount >= maxRetries) {
        throw new Error(`Failed to install node_modules via ${command}`);
      }

      const delay = Math.max(
        3_000,
        Math.pow(2, retryCount) * Math.random() * 1_250,
      );
      console.log(
        `Installing node_modules failed. Retrying install in ${(
          delay / 1000
        ).toFixed(0)} seconds...`,
      );
      if (process.env.NX_VERBOSE_LOGGING === 'true') {
        console.warn(e);
      }

      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

function getInstallCommand() {
  if (existsSync('package-lock.json')) {
    const legacyInstallInput =
      process.env.NX_CLOUD_INPUT_npm_legacy_install ||
      // allow controlling via env var form main agent so people don't need to make a custom launch template just for 1 input
      process.env.NX_CLOUD_NPM_LEGACY_INSTALL;

    if (
      legacyInstallInput !== undefined &&
      (legacyInstallInput === 'false' || legacyInstallInput === false)
    ) {
      return 'npm ci';
    } else {
      console.log(
        "Installing with --legacy-peer-deps for compatiblity, set the npm_legacy_install step input or NX_CLOUD_NPM_LEGACY_INSTALL env var to 'false' to disable.",
      );
      return 'npm ci --legacy-peer-deps';
    }
  } else if (existsSync('yarn.lock')) {
    const [major] = execSync(`yarn --version`, {
      encoding: 'utf-8',
    })
      .trim()
      .split('.');

    const useBerry = +major >= 2;
    if (useBerry) {
      return 'yarn install --immutable';
    } else {
      return 'yarn install --frozen-lockfile';
    }
  } else if (existsSync('pnpm-lock.yaml') || existsSync('pnpm-lock.yml')) {
    return 'pnpm install --frozen-lockfile';
  } else if (existsSync('bun.lock') || existsSync('bun.lockb')) {
    return bunInstall;
  }
}

// Each install step is downloaded as a standalone script.
function getBunVersion() {
  if (!existsSync('package.json')) return;
  const { packageManager } = JSON.parse(readFileSync('package.json', 'utf8'));
  if (typeof packageManager !== 'string' || !packageManager.startsWith('bun@'))
    return;

  const match = /^bun@(\d+\.\d+\.\d+(?:-[\w.-]+)?)(?:\+[\w.-]+)?$/.exec(
    packageManager,
  );
  if (!match)
    throw new Error('Expected an exact Bun version in packageManager.');
  return match[1];
}

function ensureBun(version) {
  try {
    const installed = execFileSync('bun', ['--version'], {
      encoding: 'utf8',
    }).trim();
    if (!version || installed === version) return;
  } catch {
    // Standard Node images may not include Bun.
  }

  // Install outside the checkout and expose both bun and bunx to later steps.
  const prefix = mkdtempSync(join(tmpdir(), 'nx-cloud-bun-'));
  const spec = version ? 'bun@' + version : 'bun';
  // npm 12 requires explicit permission for Bun's binary setup script.
  execFileSync(
    'npm',
    ['install', '--global', '--prefix', prefix, '--allow-scripts=bun', spec],
    {
      stdio: 'inherit',
    },
  );
  process.env.PATH = join(prefix, 'bin') + delimiter + process.env.PATH;
  if (process.env.NX_CLOUD_ENV) {
    appendFileSync(process.env.NX_CLOUD_ENV, 'PATH=' + process.env.PATH + '\n');
  }
}

function patchJest() {
  try {
    const path =
      'node_modules/jest-config/build/readConfigFileAndSetRootDir.js';
    const contents = readFileSync(path, 'utf-8');
    writeFileSync(
      path,
      contents.replace(
        "const tsNode = await import('ts-node');",
        "require('ts-node'); const tsNode = await import('ts-node');",
      ),
    );
  } catch (e) {
    if (process.env.NX_VERBOSE_LOGGING == 'true') {
      console.log(e);
    }
    console.log('no need to patch jest');
  }
}

main();
