## Usage

> [!WARNING]
> This step current does not support Windows yet.

```yaml
- name: Install Node
  uses: 'nrwl/nx-cloud-workflows/v4/workflow-steps/install-node/main.yaml'
  inputs:
    node_version: '20'
```

### Options

#### node_version

The node version to be installed. Any valid [nvm](https://github.com/nvm-sh/nvm/blob/master/README.md#usage) version is accepted.
This input is optional, as the step will also check for a `.nvmrc` file in the root of the repository.
If the file is present, the step will install the version specified in the file.
If the file is not present, the step will not install any node version and leave the default installed node version on the image for subsequent steps

For those using `volta`, the `volta.node` field in the `package.json` will also be picked up and used if present.

The current order of precedence is:

1. `node_version` input
1. `.nvmrc` file
1. `volta.node` field in `package.json`

For example:

- Install a specific node version: `node_version: '20.11.1'`
- Install latest of major node version: `node_version: '20'`

#### cache

Caches the package manager's store between runs. Off by default. Accepted values:

- `npm`, `pnpm` or `yarn`: cache the store only when the workspace uses that package manager
- `auto`: cache the store of whichever package manager the lockfile belongs to
- `false`: turn caching off

The lockfile is looked up in `NX_WORKING_DIRECTORY` (or the repository root) in this order: `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`.
The step asks the package manager where its store is, so `.npmrc`, `.yarnrc.yml` and the `packageManager` field are respected:

| Package manager | Cached directory                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------ |
| npm             | `$(npm config get cache)/_cacache`                                                                     |
| pnpm            | `pnpm store path`                                                                                      |
| yarn 1          | `yarn cache dir`                                                                                       |
| yarn 2+         | the global cache when `enableGlobalCache` is on, otherwise `cacheFolder` (skipped if committed to git) |

The cache key is the lockfile, the package manager, the store path and the agent's platform. The store is restored at the end of this step, before dependencies are installed.
On a cache miss, a post step uploads the store once all other steps have succeeded. Stores over 2 GiB or under 1 MiB are not uploaded. Cache errors are logged and never fail the step.

Uploads need a read-write access token: with a read-only token the restore still works and the upload is skipped with a message.

Use `cache` instead of a [cache step](../cache/README.md) for `~/.npm`, the pnpm store or the yarn cache.
If an earlier cache step already caches the store or a folder above it, this step leaves caching to that step and neither restores nor uploads the store.

If you do not already have a [custom launch template](https://nx.dev/ci/reference/launch-templates), you can also set the `NX_CLOUD_NODE_CACHE` environment variable in your main agent and [pass it via `--with-env-vars="NX_CLOUD_NODE_CACHE"`](https://nx.dev/ci/reference/launch-templates#pass-environment-variables-to-agents).
`NX_CLOUD_NODE_CACHE` takes precedence over the `cache` input. Use `NX_CLOUD_NODE_CACHE=false` to turn caching off; an empty value is ignored.

#### cache_base_branch

The branch to restore the store from when the current branch has no cache entry yet. Defaults to `main`.
