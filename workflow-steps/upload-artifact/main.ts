import { createPromiseClient } from '@bufbuild/connect';
import { createConnectTransport } from '@bufbuild/connect-web';
import { CacheService } from './generated_protos/cache_connect';

const name = process.env.NX_CLOUD_INPUT_name || 'artifact';
const path = process.env.NX_CLOUD_INPUT_path;

if (!path) {
  throw new Error('No path provided.');
}

const cacheClient = createPromiseClient(
  CacheService,
  createConnectTransport({
    baseUrl: 'http://127.0.0.1:9000',
  }),
);

cacheClient
  .uploadArtifact({ name, path })
  .then(() => {
    console.log(`Uploaded artifact "${name}" from ${path}`);
    process.exit(0);
  })
  .catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
