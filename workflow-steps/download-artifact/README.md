# Usage and Inputs

```yaml
jobs:
  build:
    steps:
      - name: Build
        script: pnpm nx build
      - name: Upload build output
        uses: 'nrwl/nx-cloud-workflows/<ref>/workflow-steps/upload-artifact/main.yaml'
        inputs:
          name: 'dist'
          path: 'dist'
  test:
    needs: build
    steps:
      - name: Download build output
        uses: 'nrwl/nx-cloud-workflows/<ref>/workflow-steps/download-artifact/main.yaml'
        inputs:
          name: 'dist'
          path: 'dist'
      - name: Test
        script: pnpm nx test
```

Without `name`, every artifact uploaded in the run is downloaded, each into its own directory `path/<artifact name>/`. The step fails if `name` is set and no artifact with that name was uploaded in the same run. Artifacts are downloaded 5 at a time.

## `name`

The name the artifact was uploaded under. If unspecified, all artifacts of the run are downloaded. Cannot be combined with `artifact-ids`.

## `artifact-ids`

IDs of the artifacts to download, comma-separated. The step fails if none of the IDs belong to an artifact of the run, and warns about the ones that do not. Cannot be combined with `name`. `pattern` is ignored when `artifact-ids` is set.

## `path`

Destination path. Supports basic tilde expansion. When empty, artifacts are extracted into the workspace.

## `pattern`

A glob pattern matching the names of the artifacts to download. Ignored if `name` is specified.

## `merge-multiple` ![default](https://img.shields.io/badge/default_value-%27false%27-D3D3D3)

When `false`, each artifact is extracted into its own directory `path/<artifact name>/`. When `true`, every matched artifact is extracted into `path`. If two artifacts hold a file at the same path, the files collide, as in `actions/download-artifact`.

## Outputs

- `download-path`: the absolute path the artifacts were downloaded into.

## Unsupported inputs

`run-id`, `repository` and `github-token` of `actions/download-artifact` are not supported: artifacts can only be downloaded from the current run. The step fails if one of them is set.
