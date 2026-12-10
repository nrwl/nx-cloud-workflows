// Runs on whatever Node version the workspace pinned: keep the syntax old-Node safe.
const { homedir } = require('os');
const { execFileSync } = require('child_process');
const { existsSync } = require('fs');
const path = require('path');
const http = require('http');

const CACHE_BASE_URL = 'http://127.0.0.1:9000';
const MAX_STORE_KB = 2 * 1024 * 1024;
const MIN_STORE_KB = 1024;

async function main(baseUrl) {
  const key = readEnvVar('NX_NODE_CACHE_KEY');
  const relPath = readEnvVar('NX_NODE_CACHE_PATH');
  const hit = readEnvVar('NX_NODE_CACHE_HIT');
  if (!key || !relPath || !hit) {
    console.log('Node cache is off, nothing to upload.');
    return;
  }
  if (hit === 'true') {
    console.log('Node cache: restored from cache, skipped upload.');
    return;
  }

  const storeDir = path.resolve(homedir(), 'workspace', relPath);
  if (!existsSync(storeDir)) {
    console.log(`Node cache: ${storeDir} does not exist, skipped upload.`);
    return;
  }
  const sizeKb = Number(
    execFileSync('du', ['-sk', storeDir], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 300000,
    }).split('\t')[0],
  );
  if (!(sizeKb <= MAX_STORE_KB)) {
    console.log(
      `Node cache: ${storeDir} is ${Math.round(sizeKb / 1024)} MiB, over the 2 GiB limit, skipped upload.`,
    );
    return;
  }
  if (sizeKb < MIN_STORE_KB) {
    console.log(`Node cache: ${storeDir} is under 1 MiB, skipped upload.`);
    return;
  }

  console.log(`Node cache: uploading ${storeDir}`);
  const response = await callCacheService(baseUrl, 'StoreV2', {
    key,
    paths: [relPath],
  });
  if (response.success) {
    console.log('Successfully uploaded marked directories.');
  }
  if (response.skipped) {
    console.log(
      response.skippedReason ||
        'Skipped storing to cache, another instance has already started the upload.',
    );
  }
}

function readEnvVar(name) {
  const stepGroupId = (process.env.NX_STEP_GROUP_ID || '').replace(/-/g, '_');
  return process.env[stepGroupId ? `${name}_${stepGroupId}` : name];
}

function callCacheService(baseUrl, method, body) {
  return new Promise((resolve, reject) => {
    const heartbeat = setInterval(
      () => console.log(`Node cache: still waiting for ${method}...`),
      30000,
    );
    const done = (fn, value) => {
      clearInterval(heartbeat);
      fn(value);
    };
    const data = JSON.stringify(body);
    const req = http.request(
      `${baseUrl}/nrwl.grpc.CacheService/${method}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'Content-Length': Buffer.byteLength(data),
        },
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (text += chunk));
        res.on('error', (e) => done(reject, e));
        res.on('close', () =>
          done(
            reject,
            new Error('connection closed before the response finished'),
          ),
        );
        res.on('end', () => {
          if (res.statusCode !== 200) {
            return done(reject, new Error(`HTTP ${res.statusCode} ${text}`));
          }
          try {
            done(resolve, JSON.parse(text || '{}'));
          } catch (e) {
            done(reject, e);
          }
        });
      },
    );
    req.on('error', (e) => done(reject, e));
    req.end(data);
  });
}

if (require.main === module) {
  main(CACHE_BASE_URL).catch((e) => {
    console.warn(`Node cache: upload failed: ${e.message}`);
  });
}

module.exports = { main };
