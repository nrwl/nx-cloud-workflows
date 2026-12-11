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
  await cacheClient.uploadArtifact({
    name,
    rootDirectory,
    files: filesToUpload,
  });
  console.log(`Uploaded artifact "${name}" from ${path}`);
  return 0;
}

run()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
