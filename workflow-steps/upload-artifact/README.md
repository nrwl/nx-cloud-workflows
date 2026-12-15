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

The file or directory to upload. Files are stored relative to this path.
