const { existsSync, appendFileSync } = require('fs');
const { dirname } = require('path');
const { execSync } = require('child_process');

const rustMarkers = ['Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml'];

// Tracked files only, so node_modules/build output never count.
const trackedMarkers = execSync(
  `git ls-files -z -- ${rustMarkers.map((f) => `':(glob)**/${f}'`).join(' ')}`,
  { encoding: 'utf-8' },
)
  .split('\0')
  .filter(Boolean);

if (!rustMarkers.some((f) => existsSync(f)) && trackedMarkers.length === 0) {
  console.log(
    'No Rust project detected (no Cargo.toml, Cargo.lock, or rust-toolchain.toml anywhere in the repo). Skipping Rust install.',
  );
  return;
}

console.log('Rust project detected. Installing rustup/cargo...');

const steps = [
  `curl --proto '=https' --tlsv1.3 https://sh.rustup.rs -sSf | sh -s -- -y`,
  `. "$HOME/.cargo/env"`,
];

const toolchainDirs = new Set();
if (existsSync('rust-toolchain.toml')) {
  toolchainDirs.add('.');
}
for (const file of trackedMarkers) {
  if (file.split('/').pop() === 'rust-toolchain.toml') {
    toolchainDirs.add(dirname(file));
  }
}
// Root first, then nested directories in git's order.
const orderedToolchainDirs = [...toolchainDirs].sort(
  (a, b) => (b === '.') - (a === '.'),
);
for (const dir of orderedToolchainDirs) {
  console.log(`Found rust-toolchain.toml in ${dir}`);
  steps.push(`(cd -- '${dir.replace(/'/g, `'\\''`)}' && rustup install)`);
}

steps.push('rustc --version');

execSync(steps.join(' && '), { stdio: 'inherit', shell: '/bin/bash' });

if (process.env.NX_CLOUD_ENV) {
  const cargoBin = `${process.env.HOME}/.cargo/bin`;
  appendFileSync(
    process.env.NX_CLOUD_ENV,
    `PATH=${cargoBin}:${process.env.PATH}\n`,
  );
}

console.log('Rust install complete.');
