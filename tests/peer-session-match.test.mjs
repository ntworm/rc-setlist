// Copyright (c) 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// What tells two paired computers apart: the pure helper, the reason ladder,
// the optional wire field and the texts of the two new reasons.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeCuesFingerprint } from '../src/core/cue-fingerprint.ts';
import { computeShownHealth } from '../src/runtime/peer-health.ts';
import {
  classifyPeerSession,
  cueFingerprintNames,
  setlistFingerprintFromTitles,
} from '../src/runtime/peer-session-match.ts';
import { decodePeerHealthView } from '../src/server/peer-client-message.ts';
import { peerReasonText, peerRowDisplay } from '../src/ui/peer-panel-health.ts';

const fp = (...entries) => computeCuesFingerprint(entries.map(([name, time]) => ({ name, time })));

const SET = fp(['Song A', 0], ['Song B', 100], ['Song C', 200], ['Song D', 300]);
const MOVED = fp(['Song A', 0], ['Song B', 110], ['Song C', 200], ['Song D', 300]);
const RENAMED = fp(['Song A', 0], ['Song B', 100], ['Song C', 200], ['Song E', 300]);
const HALF = fp(['Song A', 0], ['Song B', 100], ['Other 1', 200], ['Other 2', 300]);
const OTHER = fp(['Intro', 0], ['Verse', 40], ['Song A', 80], ['Outro', 90]);
const ORDER_1 = setlistFingerprintFromTitles(['Song A', 'Song B', 'Song C']);
const ORDER_2 = setlistFingerprintFromTitles(['Song B', 'Song A', 'Song C']);

test('cueFingerprintNames reads the names of the name@time entries', () => {
  assert.deepEqual(cueFingerprintNames(''), []);
  assert.deepEqual(cueFingerprintNames('A@0|B > C@1.5|x@y@2'), ['A', 'B > C', 'x@y']);
});

test('classifyPeerSession tells the Live Set, the markers and the setlist apart', () => {
  assert.equal(classifyPeerSession(SET, SET, ORDER_1, ORDER_1, 'follow'), 'match');
  assert.equal(classifyPeerSession(SET, OTHER, ORDER_1, ORDER_1, 'follow'), 'session_differs');
  assert.equal(classifyPeerSession(SET, MOVED, ORDER_1, ORDER_2, 'follow'), 'markers_differ');
  assert.equal(classifyPeerSession(SET, RENAMED, ORDER_1, ORDER_1, null), 'markers_differ');
  // Half of the names of the larger list in common is still the same Set.
  assert.equal(classifyPeerSession(SET, HALF, ORDER_1, ORDER_1, null), 'markers_differ');
  assert.equal(classifyPeerSession(SET, SET, ORDER_1, ORDER_2, 'follow'), 'setlist_differs');
  assert.equal(classifyPeerSession(SET, SET, ORDER_1, ORDER_2, 'transport'), 'setlist_differs');
});

test('classifyPeerSession never claims two Sets from an empty fingerprint', () => {
  assert.equal(classifyPeerSession('', SET, ORDER_1, ORDER_2, null), 'markers_differ');
  assert.equal(classifyPeerSession(SET, '', ORDER_1, ORDER_2, null), 'markers_differ');
  assert.equal(classifyPeerSession('', '', ORDER_1, ORDER_2, null), 'match');
});

test('classifyPeerSession keeps old peers and Independent mode out of setlist_differs', () => {
  assert.equal(classifyPeerSession(SET, SET, ORDER_1, undefined, 'follow'), 'match');
  assert.equal(classifyPeerSession(SET, SET, '', ORDER_2, 'follow'), 'match');
  assert.equal(classifyPeerSession(SET, SET, ORDER_1, ORDER_2, 'independent'), 'match');
});

test('setlistFingerprintFromTitles hashes the order, short and hex', () => {
  assert.match(ORDER_1, /^[0-9a-f]{16}$/);
  assert.equal(ORDER_1, setlistFingerprintFromTitles(['Song A', 'Song B', 'Song C']));
  assert.notEqual(ORDER_1, ORDER_2);
  assert.notEqual(
    setlistFingerprintFromTitles(['AB', 'C']),
    setlistFingerprintFromTitles(['A', 'BC']),
  );
});

function shownInput(overrides = {}) {
  const local = {
    linkHealth: 'ok',
    linkReason: 'ok',
    canAcknowledge: false,
    rttP95Ms: 10,
    drops5m: 0,
    lastDropAt: null,
    lastSeenAt: 1,
  };
  const remoteView = {
    linkHealth: 'ok',
    canAcknowledge: false,
    oscConnected: true,
    liveReady: true,
    cuesFingerprint: SET,
    outOfStep: false,
  };
  return {
    local,
    localOscConnected: true,
    localLiveReady: true,
    localOutOfStep: false,
    markersMatch: true,
    remoteView,
    ...overrides,
  };
}

const reasonOf = (overrides) => computeShownHealth(shownInput(overrides));

test('the ladder ranks session_differs over markers_differ over out_of_step, and setlist_differs stays ok', () => {
  const unstable = (reason) => ({ health: 'unstable', reason, canAcknowledge: false });
  assert.deepEqual(reasonOf({ sessionMatch: 'match' }), {
    health: 'ok',
    reason: 'ok',
    canAcknowledge: false,
  });
  assert.deepEqual(
    reasonOf({ sessionMatch: 'session_differs', markersMatch: false }),
    unstable('session_differs'),
  );
  assert.deepEqual(
    reasonOf({ sessionMatch: 'markers_differ', markersMatch: false }),
    unstable('markers_differ'),
  );
  assert.deepEqual(
    reasonOf({ sessionMatch: 'setlist_differs', localOutOfStep: true }),
    unstable('out_of_step'),
  );
  assert.deepEqual(reasonOf({ sessionMatch: 'setlist_differs' }), {
    health: 'ok',
    reason: 'setlist_differs',
    canAcknowledge: false,
  });
  assert.deepEqual(
    reasonOf({ sessionMatch: 'match', localOutOfStep: true }),
    unstable('out_of_step'),
  );
  const remoteUnstable = { ...shownInput().remoteView, linkHealth: 'unstable' };
  assert.deepEqual(
    reasonOf({ sessionMatch: 'session_differs', remoteView: remoteUnstable }),
    unstable('remote_unstable'),
  );
  const down = reasonOf({ sessionMatch: 'session_differs', localOscConnected: false });
  assert.equal(down.health, 'down');
});

test('decodePeerHealthView keeps a bounded hex setlistFingerprint and drops a bad one', () => {
  const view = shownInput().remoteView;
  assert.equal(decodePeerHealthView(view)?.setlistFingerprint, undefined);
  assert.equal(
    decodePeerHealthView({ ...view, setlistFingerprint: ORDER_1 })?.setlistFingerprint,
    ORDER_1,
  );
  for (const bad of ['', 'XYZ', 'ab cd', 'a'.repeat(129), 42, null, { x: 1 }]) {
    const decoded = decodePeerHealthView({ ...view, setlistFingerprint: bad });
    assert.ok(decoded, `a bad setlistFingerprint ${JSON.stringify(bad)} keeps the view`);
    assert.equal('setlistFingerprint' in decoded, false);
  }
});

test('the panel texts of the new reasons depend on the row side', () => {
  assert.equal(
    peerReasonText('session_differs', 'en'),
    'Different Live Sets: open the same Set on both computers',
  );
  assert.equal(
    peerReasonText('session_differs', 'pt-BR'),
    'Sessões diferentes: abra o mesmo Set do Live nos dois computadores',
  );
  const row = {
    host: 'h',
    port: 1,
    connected: true,
    markersMatch: true,
    fingerprintMismatch: false,
    health: 'unstable',
    reason: 'setlist_differs',
  };
  const inbound = { ...row, role: 'inbound' };
  assert.equal(peerRowDisplay(inbound, 'en').reasonText, 'Different setlist from the master');
  assert.equal(peerRowDisplay(inbound, 'pt-BR').reasonText, 'Setlist diferente do master');
  assert.equal(peerRowDisplay(row, 'en').reasonText, 'The slave has another setlist');
  assert.equal(peerRowDisplay(row, 'pt-BR').reasonText, 'O slave está com outro setlist');
});

test('a heartbeat view of a real set, past the old 128 characters, is accepted', async () => {
  const { decodePeerHealthView } = await import('../src/server/peer-client-message.ts');
  const { computeCuesFingerprint } = await import('../src/core/cue-fingerprint.ts');
  const cues = Array.from({ length: 12 }, (_, index) => ({
    name: `Song ${index + 1} [bpm 120]`,
    time: index * 64,
  }));
  const cuesFingerprint = computeCuesFingerprint(cues);
  assert.ok(cuesFingerprint.length > 128);
  const view = {
    linkHealth: 'ok',
    canAcknowledge: false,
    oscConnected: true,
    liveReady: true,
    outOfStep: false,
    cuesFingerprint,
  };
  assert.equal(decodePeerHealthView(view)?.cuesFingerprint, cuesFingerprint);
  assert.equal(decodePeerHealthView({ ...view, cuesFingerprint: 'x'.repeat(32_769) }), null);
});

test('a Set with more markers, or unnamed locators, is still the same Set', () => {
  const songs = computeCuesFingerprint([
    { name: 'Song A', time: 0 },
    { name: 'Song B', time: 64 },
  ]);
  const withSections = computeCuesFingerprint([
    { name: 'Song A', time: 0 },
    { name: 'Intro', time: 8 },
    { name: 'Verse', time: 16 },
    { name: 'Chorus', time: 32 },
    { name: 'Song B', time: 64 },
    { name: 'Bridge', time: 96 },
  ]);
  assert.equal(classifyPeerSession(songs, withSections, '', '', 'follow'), 'markers_differ');
  const unnamed = (time) => computeCuesFingerprint([{ name: '', time }]);
  assert.equal(classifyPeerSession(unnamed(0), unnamed(4), '', '', 'follow'), 'markers_differ');
});
