// Ported from actions/download-artifact src/download-artifact.ts at tag v4.3.0.
// Differences: artifacts come from the run's artifact list, artifact ids are
// compared as strings, and each chunk of downloads starts only after the
// previous chunk has settled.
// MIT License, Copyright (c) 2018 GitHub, Inc. and contributors
import * as path from 'path';
import { Pattern } from '@actions/glob/lib/internal-pattern';
import { MatchKind } from '@actions/glob/lib/internal-match-kind';

export const PARALLEL_DOWNLOADS = 5;

export interface ListedArtifact {
  id: string;
  name: string;
}

export interface SelectOptions {
  pattern: string;
  artifactIds: string;
  mergeMultiple: boolean;
}

export interface Log {
  info(message: string): void;
  warning(message: string): void;
}

export function selectArtifacts<T extends ListedArtifact>(
  list: T[],
  { pattern, artifactIds, mergeMultiple }: SelectOptions,
  log: Log,
): T[] {
  if (artifactIds) {
    log.info('Downloading artifacts by ID');
    const idList = artifactIds
      .split(',')
      .map((id) => id.trim())
      .filter((id) => id !== '');
    if (idList.length === 0) {
      throw new Error(`No valid artifact IDs provided in 'artifact-ids' input`);
    }
    const found = list.filter((artifact) => idList.includes(artifact.id));
    if (found.length === 0) {
      throw new Error('None of the provided artifact IDs were found');
    }
    if (found.length < idList.length) {
      const foundIds = found.map((artifact) => artifact.id);
      const missing = idList.filter((id) => !foundIds.includes(id));
      log.warning(
        `Could not find the following artifact IDs: ${missing.join(', ')}`,
      );
    }
    return found;
  }

  if (pattern) {
    log.info(`Filtering artifacts by pattern '${pattern}'`);
    // Uses @actions/glob's own matcher, which needs absolute paths, so both
    // the pattern and each name are rooted at '/'. Differs from the minimatch
    // defaults upstream uses: names starting with '.' match '*' and '?', and
    // braces ({a,b}), extglobs (+(a|b)) and a leading '!' or '#' are literal.
    const matcher = new Pattern(`/${pattern}`);
    // match() alone is not enough: a trailing '/' makes it a directory-only
    // match, and a trailing '/**' also matches the directory it is rooted at.
    // Artifacts are files, so require a file match and drop names that are
    // just that directory.
    const directory = pattern.endsWith('/**')
      ? new Pattern(`/${pattern.slice(0, -3)}`)
      : undefined;
    return list.filter(
      (artifact) =>
        (matcher.match(`/${artifact.name}`) & MatchKind.File) !== 0 &&
        !(directory && directory.match(`/${artifact.name}`) !== MatchKind.None),
    );
  }

  log.info(
    'No input name, artifact-ids or pattern filtered specified, downloading all artifacts',
  );
  if (!mergeMultiple) {
    log.info(
      'An extra directory with the artifact name will be created for each download',
    );
  }
  return list;
}

export function destination(
  resolvedPath: string,
  name: string,
  mergeMultiple: boolean,
): string {
  return mergeMultiple ? resolvedPath : path.join(resolvedPath, name);
}

export async function downloadInChunks<T>(
  items: T[],
  fn: (item: T) => Promise<void>,
  parallel = PARALLEL_DOWNLOADS,
): Promise<void> {
  for (let i = 0; i < items.length; i += parallel) {
    await Promise.all(items.slice(i, i + parallel).map(fn));
  }
}
