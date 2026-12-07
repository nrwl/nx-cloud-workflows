import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createPromiseClient } from '@bufbuild/connect';
import { createConnectTransport } from '@bufbuild/connect-web';
import { CacheService } from './generated_protos/cache_connect';
import { destination, downloadInChunks, selectArtifacts } from './select';

function getInput(name: string): string {
  return (process.env[`NX_CLOUD_INPUT_${name}`] ?? '').trim();
}

function getBooleanInput(name: string): boolean {
  const value = getInput(name) || 'false';
  if (['true', 'True', 'TRUE'].includes(value)) return true;
  if (['false', 'False', 'FALSE'].includes(value)) return false;
  throw new TypeError(
    `Input does not meet YAML 1.2 "Core Schema" specification: ${name}\n` +
      `Support boolean input list: \`true | True | TRUE | false | False | FALSE\``,
  );
}

function setOutput(key: string, value: string): void {
  const file = process.env['NX_CLOUD_OUTPUT'];
  if (!file) {
    throw new Error('NX_CLOUD_OUTPUT is not set');
  }
  const delimiter = `ghadelimiter_${randomUUID()}`;
  appendFileSync(file, `${key}<<${delimiter}\n${value}\n${delimiter}\n`);
}

async function run(): Promise<void> {
  for (const unsupported of ['run-id', 'repository', 'github-token']) {
    if (getInput(unsupported)) {
      throw new Error(
        `Input '${unsupported}' is not supported: artifacts can only be downloaded from the current run`,
      );
    }
  }

  const name = getInput('name');
  const artifactIds = getInput('artifact-ids');
  const pattern = getInput('pattern');
  const mergeMultiple = getBooleanInput('merge-multiple');

  let inputPath = getInput('path');
  if (inputPath.startsWith('~')) {
    inputPath = inputPath.replace('~', os.homedir());
  }
  const resolvedPath = path.resolve(
    inputPath || process.env['NX_CLOUD_REPOSITORY_DIR'] || process.cwd(),
  );

  if (name && artifactIds) {
    throw new Error(
      `Inputs 'name' and 'artifact-ids' cannot be used together. Please specify only one.`,
    );
  }

  const cacheClient = createPromiseClient(
    CacheService,
    createConnectTransport({
      baseUrl: 'http://127.0.0.1:9000',
    }),
  );

  let downloaded: number;
  if (name) {
    console.log('Downloading single artifact');
    await cacheClient.downloadArtifact({ name, path: resolvedPath });
    downloaded = 1;
  } else {
    const { artifacts } = await cacheClient.listArtifacts({});
    const selected = selectArtifacts(
      artifacts,
      { pattern, artifactIds, mergeMultiple },
      { info: console.log, warning: console.warn },
    );
    if (selected.length) {
      console.log('Preparing to download the following artifacts:');
      for (const artifact of selected) {
        console.log(
          `- ${artifact.name} (ID: ${artifact.id}, Size: ${artifact.sizeBytes}, Expected Digest: ${artifact.digest})`,
        );
      }
    }
    await downloadInChunks(selected, async (artifact) => {
      await cacheClient.downloadArtifact({
        name: artifact.name,
        path: destination(resolvedPath, artifact.name, mergeMultiple),
      });
    });
    downloaded = selected.length;
  }

  console.log(`Total of ${downloaded} artifact(s) downloaded`);
  setOutput('download-path', resolvedPath);
  console.log('Download artifact has finished successfully');
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(
      `Unable to download artifact(s): ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exit(1);
  });
