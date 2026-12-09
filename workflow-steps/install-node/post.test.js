// os.homedir() reads the real environment, not jest's process.env
jest.mock('os', () => ({
  ...jest.requireActual('os'),
  homedir: () => process.env.HOME,
}));
jest.mock('child_process', () => {
  const actual = jest.requireActual('child_process');
  return { ...actual, execFileSync: jest.fn(actual.execFileSync) };
});

const childProcess = require('child_process');
const { EventEmitter } = require('events');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { main } = require('./post');

function startServer(payload) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      requests.push({ url: req.url, body: JSON.parse(body) });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        requests,
        close: () => new Promise((r) => server.close(r)),
      }),
    ),
  );
}

describe('post', () => {
  const originalEnv = { ...process.env };
  let home, logs;

  beforeEach(() => {
    home = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'install-node-post-')),
    );
    fs.mkdirSync(path.join(home, 'workspace'));
    fs.mkdirSync(path.join(home, '.npm', '_cacache'), { recursive: true });
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('NX_')) delete process.env[key];
    }
    Object.assign(process.env, {
      HOME: home,
      NX_STEP_GROUP_ID: 'install-node',
      NX_NODE_CACHE_KEY_install_node: 'abc',
      NX_NODE_CACHE_PATH_install_node: '../.npm/_cacache',
      NX_NODE_CACHE_HIT_install_node: 'false',
    });
    logs = [];
    jest
      .spyOn(console, 'log')
      .mockImplementation((...args) => logs.push(args.join(' ')));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    Object.assign(process.env, originalEnv);
  });

  async function runPost(payload = { success: true }) {
    const server = await startServer(payload);
    try {
      await main(server.url);
    } finally {
      await server.close();
    }
    return server.requests;
  }

  it('does nothing without a handoff from main', async () => {
    delete process.env.NX_NODE_CACHE_KEY_install_node;
    expect(await runPost()).toEqual([]);
    expect(logs).toEqual(['Node cache is off, nothing to upload.']);
  });

  it('skips the upload after a restore hit', async () => {
    process.env.NX_NODE_CACHE_HIT_install_node = 'true';
    expect(await runPost()).toEqual([]);
  });

  it('skips a store that does not exist', async () => {
    fs.rmSync(path.join(home, '.npm'), { recursive: true });
    expect(await runPost()).toEqual([]);
  });

  it('skips a store over 2 GiB', async () => {
    childProcess.execFileSync.mockReturnValueOnce('2097153\t/x\n');
    expect(await runPost()).toEqual([]);
    expect(logs.some((l) => l.includes('over the 2 GiB limit'))).toBe(true);
  });

  it('skips a store under 1 MiB', async () => {
    expect(await runPost()).toEqual([]);
    expect(logs.some((l) => l.includes('under 1 MiB'))).toBe(true);
  });

  it('uploads the store on a miss', async () => {
    childProcess.execFileSync.mockReturnValueOnce('2048\t/x\n');
    const requests = await runPost({ success: true });
    expect(requests).toEqual([
      {
        url: '/nrwl.grpc.CacheService/StoreV2',
        body: { key: 'abc', paths: ['../.npm/_cacache'] },
      },
    ]);
    expect(logs).toContain('Successfully uploaded marked directories.');
  });

  it('fails instead of hanging when the connection drops like on Node 14', async () => {
    childProcess.execFileSync.mockReturnValueOnce('2048\t/x\n');
    jest.spyOn(http, 'request').mockImplementation((url, options, onRes) => {
      const req = new EventEmitter();
      req.end = () => {
        const res = Object.assign(new EventEmitter(), {
          statusCode: 200,
          setEncoding: () => {},
        });
        onRes(res);
        res.emit('aborted');
        res.emit('close');
      };
      return req;
    });
    await expect(main('http://127.0.0.1:1')).rejects.toThrow(
      'connection closed before the response finished',
    );
  });

  it("prints the server's skipped reason", async () => {
    childProcess.execFileSync.mockReturnValueOnce('2048\t/x\n');
    await runPost({ skipped: true, skippedReason: 'read-only token' });
    expect(logs).toContain('read-only token');
  });
});
