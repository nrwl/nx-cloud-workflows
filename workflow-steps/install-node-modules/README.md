```yaml
- name: Install Node Modules
  uses: 'nrwl/nx-cloud-workflows/v4/workflow-steps/install-node-modules/main.yaml'
  inputs:
    npm_legacy_install: 'true'
```

### Bun

With `bun.lock` or `bun.lockb`, this step and `install-node-modules-if-present` run `bun install --frozen-lockfile`. Existing npm, Yarn and pnpm lockfiles take precedence.

The step reuses Bun on `PATH` when it matches the exact `packageManager` version in `package.json` (for example, `bun@1.3.14`), or any installed Bun when no version is specified. Otherwise it installs Bun via npm in a temporary directory and makes `bun` and `bunx` available to subsequent steps.

### Options

#### npm_legacy_install

This input is optional and defaults to `true` if not specified.

If set to `true`, the step will install the node modules using `npm ci --legacy-peer-deps` when the npm package manager is used.

If set to `false`, the step will install the node modules using `npm ci` when the npm package manager is used.

If you do not already have a [custom launch template](https://nx.dev/ci/reference/launch-templates), you can also control this behavior by setting the `NX_CLOUD_NPM_LEGACY_INSTALL` environment variable to `true` or `false` in your main agent and [pass the variable via `--with-env-vars="NX_CLOUD_NPM_LEGACY_INSTALL"`](https://nx.dev/ci/reference/launch-templates#pass-environment-variables-to-agents)

### Working Directory

If your Nx workspace is in a subdirectory, the step will automatically use the `NX_WORKING_DIRECTORY` environment variable to change to the correct directory before detecting the package manager and installing dependencies.
