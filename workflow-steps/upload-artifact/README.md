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
`\r` `\n` `\` `/`. Uploading the same name twice in a run replaces the earlier artifact.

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
