// Copyright (c) 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// Pure classification of what tells two paired computers apart.
//
// The cue fingerprint of a Live Set is a list of `name@time` entries joined
// by `|`. Two computers hold the same Live Set when their locators carry
// mostly the same names, whatever the times are; a moved or renamed marker
// keeps the names but changes the fingerprint.

import type { PeerFollowMode } from '../types.js';

/** What the fingerprints of two paired computers tell apart. */
export type PeerSessionMatch = 'match' | 'session_differs' | 'markers_differ' | 'setlist_differs';

/**
 * The locator names of a cue fingerprint, in the order the set carries them.
 */
export function cueFingerprintNames(fingerprint: string): string[] {
  if (!fingerprint) return [];
  const names: string[] = [];
  for (const entry of fingerprint.split('|')) {
    if (!entry) continue;
    const at = entry.lastIndexOf('@');
    // An unnamed locator is '@time': its name is empty, never its time.
    names.push(at >= 0 ? entry.slice(0, at) : entry);
  }
  return names;
}

/**
 * The locator names of a cue fingerprint, without repetitions.
 */
function distinctNames(names: readonly string[]): string[] {
  return [...new Set(names)];
}

/**
 * How many locator names the two cue lists have in common.
 */
function namesInCommon(local: readonly string[], remote: readonly string[]): number {
  const remoteNames = new Set(remote);
  let common = 0;
  for (const name of new Set(local)) {
    if (remoteNames.has(name)) common += 1;
  }
  return common;
}

/**
 * Whether the two Live Sets are different enough to be two different Sets.
 *
 * Two lists of locators belong to the same Live Set when at least half of
 * the names of the smaller list are in the larger one: a Set with more
 * section markers, or a trimmed copy, is still the same Set.
 */
function sessionDiffers(local: readonly string[], remote: readonly string[]): boolean {
  const smaller = Math.min(local.length, remote.length);
  if (smaller === 0) return false;
  return namesInCommon(local, remote) * 2 < smaller;
}

/**
 * Whether the two computers show a different active setlist.
 *
 * A peer that does not publish a setlist fingerprint (the 1.4.0 peers) never
 * shows a different setlist, and a slave in Independent mode keeps its own
 * setlist on purpose.
 */
function setlistDiffers(
  localSetlistFingerprint: string | undefined,
  remoteSetlistFingerprint: string | undefined,
  followMode: PeerFollowMode | null | undefined,
): boolean {
  if (!localSetlistFingerprint || !remoteSetlistFingerprint) return false;
  if (followMode === 'independent') return false;
  return localSetlistFingerprint !== remoteSetlistFingerprint;
}

/**
 * Tells the three ways two paired computers can differ apart.
 *
 * `session_differs` means the two computers hold different Live Sets,
 * `markers_differ` means the same Live Set with a marker moved or renamed,
 * and `setlist_differs` means the same Live Set with a different active
 * setlist. An empty fingerprint on either side never claims two Live Sets:
 * it falls back to the plain comparison of the two fingerprints.
 */
export function classifyPeerSession(
  localFingerprint: string,
  remoteFingerprint: string,
  localSetlistFingerprint: string | undefined,
  remoteSetlistFingerprint: string | undefined,
  followMode: PeerFollowMode | null | undefined,
): PeerSessionMatch {
  if (!localFingerprint || !remoteFingerprint) {
    return localFingerprint === remoteFingerprint ? 'match' : 'markers_differ';
  }
  const local = distinctNames(cueFingerprintNames(localFingerprint));
  const remote = distinctNames(cueFingerprintNames(remoteFingerprint));
  if (sessionDiffers(local, remote)) return 'session_differs';
  if (localFingerprint !== remoteFingerprint) return 'markers_differ';
  return setlistDiffers(localSetlistFingerprint, remoteSetlistFingerprint, followMode)
    ? 'setlist_differs'
    : 'match';
}

/**
 * A short hash of a text, as eight hexadecimal characters.
 */
function hashText(text: string, seed: number): string {
  let hash = seed >>> 0;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * A short hash of the ordered song titles of the active setlist.
 *
 * The hash says which setlist is showing, not what it holds: the same songs
 * in another order hash differently, the same order always hashes the same
 * way.
 */
export function setlistFingerprintFromTitles(titles: readonly string[]): string {
  const text = titles.join('\u0000');
  return `${hashText(text, 0x811c9dc5)}${hashText(text, 0x9e3779b9)}`;
}
