import { describe, expect, it } from '@jest/globals';
import {
  destination,
  downloadInChunks,
  selectArtifacts,
  type Log,
} from './select';

const list = [
  { id: 'aaa', name: 'report-a' },
  { id: 'bbb', name: 'report-b' },
  { id: 'ccc', name: 'other' },
];

function recorder() {
  const warnings: string[] = [];
  const log: Log = { info: () => {}, warning: (m) => warnings.push(m) };
  return { log, warnings };
}

const none = { pattern: '', artifactIds: '', mergeMultiple: false };

describe('selectArtifacts', () => {
  it('returns every artifact when neither pattern nor ids are given', () => {
    expect(selectArtifacts(list, none, recorder().log)).toEqual(list);
  });

  it('keeps only the names matching the pattern', () => {
    const names = selectArtifacts(
      list,
      { ...none, pattern: 'report-*' },
      recorder().log,
    ).map((a) => a.name);
    expect(names).toEqual(['report-a', 'report-b']);
  });

  it('picks the artifact with the given id and warns about an unknown id', () => {
    const { log, warnings } = recorder();
    const picked = selectArtifacts(
      list,
      { ...none, artifactIds: 'bbb, nope' },
      log,
    );
    expect(picked).toEqual([list[1]]);
    expect(warnings).toEqual([
      'Could not find the following artifact IDs: nope',
    ]);
  });

  it('ignores the pattern when ids are given', () => {
    const picked = selectArtifacts(
      list,
      { ...none, pattern: 'report-*', artifactIds: 'ccc' },
      recorder().log,
    );
    expect(picked).toEqual([list[2]]);
  });

  it('throws when none of the ids exist', () => {
    expect(() =>
      selectArtifacts(list, { ...none, artifactIds: 'x' }, recorder().log),
    ).toThrow('None of the provided artifact IDs were found');
  });

  it('throws when the ids are only separators', () => {
    expect(() =>
      selectArtifacts(list, { ...none, artifactIds: ' , ' }, recorder().log),
    ).toThrow("No valid artifact IDs provided in 'artifact-ids' input");
  });
});

describe('destination', () => {
  it('puts each artifact in a directory named after it', () => {
    expect(destination('/work', 'dist', false)).toBe('/work/dist');
  });

  it('extracts straight into the path with merge-multiple', () => {
    expect(destination('/work', 'dist', true)).toBe('/work');
  });
});

describe('downloadInChunks', () => {
  it('runs all 12 items and never has more than 5 in flight', async () => {
    let inFlight = 0;
    let max = 0;
    let done = 0;
    await downloadInChunks(
      Array.from({ length: 12 }, (_, i) => i),
      async () => {
        inFlight++;
        max = Math.max(max, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight--;
        done++;
      },
    );
    expect(done).toBe(12);
    expect(max).toBe(5);
  });
});
