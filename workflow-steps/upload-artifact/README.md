# Usage and Inputs

```yaml
- name: Upload build output
  uses: 'nrwl/nx-cloud-workflows/<ref>/workflow-steps/upload-artifact/main.yaml'
  inputs:
    name: 'dist'
    path: 'dist'
```

A job in the same run can fetch the artifact with the
[download-artifact](../download-artifact/README.md) step.

## `name` ![default](https://img.shields.io/badge/default_value-%27artifact%27-D3D3D3)

The artifact name. It must not be blank and must not contain any of these characters: `"` `:` `<` `>` `|` `*` `?`
`\r` `\n` `\` `/`. Artifact names are unique within a run: uploading a name that an earlier upload in the run already completed fails unless `overwrite` is `true`. A re-run starts with no artifacts and uploads its own.

## `path` ![required](https://img.shields.io/badge/required-E53935)

A file, directory or wildcard pattern that describes what to upload. It can span several lines to upload more than one
location, and a line starting with `!` excludes what it matches:

```yaml
path: |
  dist/a/**
  !dist/a/*.map
  dist/b
```

Patterns use the same glob syntax as [actions/upload-artifact](https://github.com/actions/upload-artifact). Files are
stored relative to the least common ancestor of the search paths (`dist` in the example above, so `a/x.js` and
`b/y.txt`). A single file that is named without a wildcard is stored under its own name. A symlinked file is stored as
its contents.

## `if-no-files-found` ![default](https://img.shields.io/badge/default_value-%27warn%27-D3D3D3)

What happens when `path` matches no files. Nothing is uploaded in any case.

- `warn`: print a warning and pass the step.
- `error`: fail the step.
- `ignore`: print a message and pass the step.

## `include-hidden-files` ![default](https://img.shields.io/badge/default_value-%27false%27-D3D3D3)

When `true`, files and directories whose names start with `.` are included. By default they are excluded.

## `overwrite` ![default](https://img.shields.io/badge/default_value-%27false%27-D3D3D3)

When `true`, an artifact with the same name is replaced by the new upload and gets a new id. When `false`, the step fails
if an artifact with that name already exists in the run. It does not fail if the artifact does not exist.

## `compression-level` ![default](https://img.shields.io/badge/default_value-%276%27-D3D3D3)

The gzip level of the artifact archive, from `0` (no compression) to `9` (best compression). Use `0` for large files that
do not compress well.

## `retention-days`

Accepted for compatibility with actions/upload-artifact: empty or `0` means the default, otherwise the value must be a
number of at least 1. It is not enforced yet: every artifact is kept for 30 days.

# Outputs

The step sets these outputs, which later steps read as `${{ steps.<id>.outputs.<output> }}`:

```yaml
- id: upload
  uses: 'nrwl/nx-cloud-workflows/<ref>/workflow-steps/upload-artifact/main.yaml'
  inputs:
    path: 'dist'
- run: echo "${{ steps.upload.outputs.artifact-id }}"
```

- `artifact-id`: the id of the artifact that was just uploaded.
- `artifact-digest`: the SHA-256 digest of the stored archive.
- `artifact-url`: the Nx Cloud page of the run that holds the artifact.
