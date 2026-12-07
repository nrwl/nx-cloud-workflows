import { appendFileSync } from 'node:fs';
import { createPromiseClient } from '@bufbuild/connect';
import { createConnectTransport } from '@bufbuild/connect-web';
import { CacheService } from './generated_protos/cache_connect';
import { findFilesToUpload } from './search';

const noFileOptions = ['warn', 'error', 'ignore'];

function getInput(name: string, fallback: string): string {
  return (process.env[`NX_CLOUD_INPUT_${name}`] ?? '').trim() || fallback;
}

function getBooleanInput(name: string): boolean {
  const value = getInput(name, 'false');
  if (['true', 'True', 'TRUE'].includes(value)) return true;
  if (['false', 'False', 'FALSE'].includes(value)) return false;
  throw new TypeError(
    `Input does not meet YAML 1.2 "Core Schema" specification: ${name}\n` +
      `Support boolean input list: \`true | True | TRUE | false | False | FALSE\``,
  );
}

function getCompressionLevel(): number {
  const level = parseInt(getInput('compression-level', '6'), 10);
  if (isNaN(level)) {
    throw new Error('Invalid compression-level');
  }
  if (level < 0 || level > 9) {
    throw new Error('Invalid compression-level. Valid values are 0-9');
  }
  return level;
}

function checkRetentionDays(): void {
  const raw = getInput('retention-days', '');
  if (!raw) return;
  const days = parseInt(raw, 10);
  if (isNaN(days) || days < 0) {
    throw new Error('Invalid retention-days');
  }
  if (days > 0) {
    console.log(
      'retention-days is not supported yet: artifacts are kept for 30 days',
    );
  }
}

function setOutputs(outputs: Record<string, string>): void {
  const file = process.env['NX_CLOUD_OUTPUT'];
  if (!file) {
    throw new Error('NX_CLOUD_OUTPUT is not set');
  }
  appendFileSync(
    file,
    Object.entries(outputs)
      .map(([key, value]) => `${key}=${value}\n`)
      .join(''),
  );
}

async function run(): Promise<number> {
  const name = getInput('name', 'artifact');
  const path = getInput('path', '');
  if (!path) {
    throw new Error('No path provided.');
  }
  const ifNoFilesFound = getInput('if-no-files-found', 'warn');
  if (!noFileOptions.includes(ifNoFilesFound)) {
    throw new Error(
      `Unrecognized if-no-files-found input. Provided: ${ifNoFilesFound}. Available options: ${noFileOptions}`,
    );
  }
  const includeHiddenFiles = getBooleanInput('include-hidden-files');
  const overwrite = getBooleanInput('overwrite');
  const compressionLevel = getCompressionLevel();
  checkRetentionDays();

  const { filesToUpload, rootDirectory } = await findFilesToUpload(
    path,
    includeHiddenFiles,
  );

  if (filesToUpload.length === 0) {
    const message = `No files were found with the provided path: ${path}. No artifacts will be uploaded.`;
    if (ifNoFilesFound === 'error') {
      console.error(message);
      return 1;
    }
    (ifNoFilesFound === 'warn' ? console.warn : console.log)(message);
    return 0;
  }

  const s = filesToUpload.length === 1 ? '' : 's';
  console.log(
    `With the provided path, there will be ${filesToUpload.length} file${s} uploaded`,
  );

  const cacheClient = createPromiseClient(
    CacheService,
    createConnectTransport({
      baseUrl: 'http://127.0.0.1:9000',
    }),
  );
  const response = await cacheClient.uploadArtifact({
    name,
    rootDirectory,
    files: filesToUpload,
    overwrite,
    compressionLevel,
  });
  console.log(
    `Artifact ${name} has been successfully uploaded! Artifact ID is ${response.artifactId}`,
  );
  console.log(`Artifact download URL: ${response.artifactUrl}`);
  setOutputs({
    'artifact-id': response.artifactId,
    'artifact-digest': response.artifactDigest,
    'artifact-url': response.artifactUrl,
  });
  return 0;
}

run()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
