import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { findFilesToUpload } from './search';

describe('findFilesToUpload', () => {
  const originalCwd = process.cwd();
  let tmp: string;

  beforeAll(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'upload-')));
    for (const f of [
      'dist/a/x.js',
      'dist/a/x.js.map',
      'dist/b/y.txt',
      'dist/b/.env',
      'dist/b/.cache/z',
      'target.txt',
    ]) {
      fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
      fs.writeFileSync(path.join(tmp, f), f);
    }
    fs.symlinkSync('../../target.txt', path.join(tmp, 'dist/b/link.txt'));
    process.chdir(tmp);
  });

  afterAll(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const rel = (files: string[]) =>
    files.map((f) => path.relative(tmp, f)).sort();
  const multi = 'dist/a/**\n!dist/a/*.map\ndist/b';

  it('multi-line path with an exclude roots at the common ancestor and skips hidden files', async () => {
    const result = await findFilesToUpload(multi);
    expect(result.rootDirectory).toBe(path.join(tmp, 'dist'));
    expect(rel(result.filesToUpload)).toEqual([
      'dist/a/x.js',
      'dist/b/link.txt',
      'dist/b/y.txt',
    ]);
  });

  it('multi-line path with hidden files included lists dotfiles and dot directories', async () => {
    const result = await findFilesToUpload(multi, true);
    expect(rel(result.filesToUpload)).toEqual(
      expect.arrayContaining(['dist/b/.env', 'dist/b/.cache/z']),
    );
  });

  it('single file path roots at the file parent directory', async () => {
    const result = await findFilesToUpload('dist/b/y.txt');
    expect(result.rootDirectory).toBe(path.join(tmp, 'dist/b'));
    expect(rel(result.filesToUpload)).toEqual(['dist/b/y.txt']);
  });

  it('symlinked file is listed by its link path', async () => {
    const result = await findFilesToUpload('dist/b/link.txt');
    expect(result.filesToUpload).toEqual([path.join(tmp, 'dist/b/link.txt')]);
  });

  it('pattern matching nothing returns no files', async () => {
    const result = await findFilesToUpload('nothing/**');
    expect(result.filesToUpload).toEqual([]);
  });
});
