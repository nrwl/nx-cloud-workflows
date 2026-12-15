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

The step fails if no artifact with that name was uploaded in the same run.

## `name` ![default](https://img.shields.io/badge/default_value-%27artifact%27-D3D3D3)

The name the artifact was uploaded under.

## `path`

The directory to extract the artifact into. When empty, the artifact is extracted into the workspace.
