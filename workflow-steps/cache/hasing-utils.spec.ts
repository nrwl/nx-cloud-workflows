import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import * as crypto from 'node:crypto';
import * as path from 'node:path';
import { buildCachePaths, cachePathsEnvValue, hashKey } from './hashing-utils';

describe('hashing-utils', () => {
  const testDir = path.join(__dirname, 'test-files');
  let consoleWarnSpy;

  beforeEach(() => {
    consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleWarnSpy.mockRestore();
  });

  it('should hash a single file', () => {
    expect(hashKey(`${testDir}/yarn.lock`)).toEqual(
      '6ef0d64a2ac614adc8dac86db67244e77cdad3253a65fb8e2b7c11ed4cbb466a',
    );
  });

  it('should hash multiple files', () => {
    expect(hashKey(`${testDir}/yarn.lock | ${testDir}/main.js`)).toEqual(
      'e5c39d066ffa2cd0d38165a018aaac3118b1c81d8f4631335e0f19cda6fa8e65',
    );
  });

  it('should hash simple strings', () => {
    expect(
      hashKey(`${testDir}/yarn.lock | ${testDir}/main.js | "test1"`),
    ).toEqual(
      '16b5f107c209ad4d76dffc803beba37b7e836ca2ca229731c8bc88040874a003',
    );
    expect(
      hashKey(`${testDir}/yarn.lock | ${testDir}/main.js | "test2"`),
    ).toEqual(
      '226f813c92638665c8daa0920cfb83e5f33732f8843042deee348032a1abee40',
    );
  });

  it('should keep a quoted literal containing | as one literal', () => {
    const v1 = hashKey(`"deps|v1" | "dist"`);
    expect(v1).toEqual(
      crypto.createHash('sha256').update('deps|v1 | dist').digest('hex'),
    );
    expect(v1).not.toEqual(hashKey(`"deps|v2" | "dist"`));
  });

  it('should hash keys without | inside quotes as before', () => {
    expect(hashKey(`"deps" | ${testDir}/yarn.lock | "dist,tmp"`)).toEqual(
      '8205cf50ae256c186e127c2f471b551c3e9316b3304f9c18ee363be16e6f09fa',
    );
    expect(
      hashKey(`${testDir}/yarn.lock | "v1" | ${testDir}/main.js | "dist"`),
    ).toEqual(
      '22a95210cd51a289aa1b67b2f439b049f3cd4c149b9e3eb99d12ef6e04f055bf',
    );
    expect(hashKey(`"a"b | "c"`)).toEqual(
      '74e3cb4a06f207a70d86ce7e60d27968d890b82bed127b8664d91d0f5bcc1b83',
    );
    expect(hashKey(`" | "x"`)).toEqual(
      '7b8cecf2d3bd0a4fc5098b91e8cd276b290d60a5f51eec205258deb9c5bbfc3e',
    );
    expect(hashKey(`""`)).toEqual('');
  });

  it('should treat an unterminated quote as before', () => {
    expect(hashKey(`"unterminated | ${testDir}/yarn.lock`)).toEqual(
      'c329c406dc0fd36d30362f417139693f46bce0f4c86ae3f992003f5a1b1f37ef',
    );
  });

  it('should validate simple dirs', () => {
    let input = `test-files/packages/app1`;
    let expected = [`test-files/packages/app1`];
    expect(buildCachePaths(input)).toEqual(expected);

    input = `test-files/packages/app2\ntest-files/packages/app3\n\n`;
    expected = [`test-files/packages/app2`, `test-files/packages/app3`];
    expect(buildCachePaths(input)).toEqual(expected);

    input = `test-files/yarn.lock\ntest-files/packages/app3\n\n`;
    expected = [`test-files/yarn.lock`, `test-files/packages/app3`];
    expect(buildCachePaths(input)).toEqual(expected);

    input = `test-files/yarn.lock\ntest-files/main.js`;
    expected = [`test-files/yarn.lock`, `test-files/main.js`];
    expect(buildCachePaths(input)).toEqual(expected);
  });

  it('should warn when invalid dirs are specified', () => {
    const input = `test-files/packages/app6`;
    buildCachePaths(input);
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      'The following paths are not valid or empty:\n' +
        'test-files/packages/app6',
    );
  });

  it('should warn when invalid dirs are specified', () => {
    const input = `test-files/packages/app2\ntest-files/packages/app7\n\n`;
    buildCachePaths(input);
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      'The following paths are not valid or empty:\n' +
        'test-files/packages/app7',
    );
  });

  it('should support glob paths', () => {
    let input = `test-files/packages/*/mock_node_modules`;
    let expected = [
      `test-files/packages/app3/mock_node_modules`,
      `test-files/packages/app2/mock_node_modules`,
      `test-files/packages/app1/mock_node_modules`,
    ];
    expect(buildCachePaths(input)).toEqual(expected);

    // it should filter out duplicates
    input = `test-files/packages/app1/mock_node_modules\ntest-files/packages/*/mock_node_modules\ntest-files/packages`;
    expected = [
      `test-files/packages/app1/mock_node_modules`,
      `test-files/packages/app3/mock_node_modules`,
      `test-files/packages/app2/mock_node_modules`,
      `test-files/packages`,
    ];
    expect(buildCachePaths(input)).toEqual(expected);
  });

  it('should filter out duplicates', () => {
    const input = `test-files/packages/app1\ntest-files/packages/app1/mock_node_modules\ntest-files/packages/*/mock_node_modules\ntest-files/packages`;
    const expected = [
      `test-files/packages/app1`,
      `test-files/packages/app1/mock_node_modules`,
      `test-files/packages/app3/mock_node_modules`,
      `test-files/packages/app2/mock_node_modules`,
      `test-files/packages`,
    ];
    expect(buildCachePaths(input)).toEqual(expected);
  });

  it('records the expanded paths as one JSON line', () => {
    expect(
      cachePathsEnvValue(
        buildCachePaths(`test-files/packages/app1/mock_node_modules\n../.npm`),
      ),
    ).toBe(
      JSON.stringify([
        path.resolve('test-files/packages/app1/mock_node_modules'),
        path.resolve('../.npm'),
      ]),
    );
  });

  it('does not record paths that would make a long env line', () => {
    expect(cachePathsEnvValue(['a'.repeat(9000)])).toBeNull();
  });
});
