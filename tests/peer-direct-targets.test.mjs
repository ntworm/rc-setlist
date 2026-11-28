// Copyright (c) 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// Unit tests for the direct targets and command acks the master hands to a
// controller phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bridgeState } from '../src/runtime/bridge-state.ts';
import {
  buildCommandAck,
  buildDirectTargets,
  publishDirectTargets,
  resetDirectTargets,
} from '../src/runtime/peer-direct-targets.ts';

function source(key, config, followMode = 'follow') {
  return { key, config: { port: 4444, ...config }, state: { followMode } };
}

test('buildDirectTargets lists slaves with a direct token, skipping independent ones', () => {
  const { targets, followingCount } = buildDirectTargets([
    source('b:4444', { host: '10.0.0.3', directToken: 'tb', directHost: '192.168.0.3' }),
    source('a:4444', { host: '10.0.0.2', directToken: 'ta' }),
    source('c:4444', { host: '10.0.0.4' }),
    source('d:4444', { host: '10.0.0.5', directToken: 'td' }, 'independent'),
    source('e:4444', { host: '10.0.0.6', directToken: 'te' }, 'transport'),
  ]);
  assert.deepEqual(
    targets.map((t) => [t.key, t.host, t.directToken]),
    [
      ['a:4444', '10.0.0.2', 'ta'],
      ['b:4444', '192.168.0.3', 'tb'],
      ['e:4444', '10.0.0.6', 'te'],
    ],
  );
  // c has no direct token (paired before 1.3.0) but still follows the master.
  assert.equal(followingCount, 4);
});

test('a link stopped on a changed certificate or another version gets no direct target', () => {
  const stopped = { ...source('a:4444', { host: 'h1', directToken: 't1' }), stopped: true };
  const cert = source('b:4444', { host: 'h2', directToken: 't2' });
  cert.state.fingerprintMismatch = true;
  const version = source('c:4444', { host: 'h3', directToken: 't3' });
  version.state.versionMismatch = true;
  const ok = source('d:4444', { host: 'h4', directToken: 't4' });
  const frame = buildDirectTargets([stopped, cert, version, ok]);
  assert.deepEqual(
    frame.targets.map((t) => t.key),
    ['d:4444'],
  );
  assert.equal(frame.followingCount, 1);
});

test('remote follow mode wins over the stored state', () => {
  const s = source('a:4444', { host: 'h', directToken: 't' });
  s.remoteFollowMode = () => 'independent';
  assert.equal(buildDirectTargets([s]).targets.length, 0);
});

test('publishDirectTargets sends only when the list changed', () => {
  const sent = [];
  const saved = bridgeState.wsServer;
  bridgeState.wsServer = { sendToControllers: (p) => sent.push(p) };
  try {
    resetDirectTargets();
    const list = [{ key: 'a', host: 'h', port: 1, directToken: 't' }];
    publishDirectTargets({ targets: list, followingCount: 1 });
    publishDirectTargets({ targets: [...list], followingCount: 1 });
    publishDirectTargets({ targets: [], followingCount: 1 });
    assert.equal(sent.length, 2);
    assert.equal(sent[0].type, 'direct_targets');
    assert.equal(sent[0].followingCount, 1);
    assert.deepEqual(sent[1].targets, []);
    resetDirectTargets();
    publishDirectTargets({ targets: [], followingCount: 1 });
    assert.equal(sent.length, 3);
  } finally {
    bridgeState.wsServer = saved;
    resetDirectTargets();
  }
});

test('buildCommandAck strips the wire id and gives the time left', () => {
  const ack = buildCommandAck('orig-1', {
    wireCommand: { type: 'play', commandId: 'peer-xyz' },
    transportSeq: 4,
    deadlineAt: 1900.4,
    createdAt: 1000,
  });
  assert.deepEqual(ack, {
    type: 'command_ack',
    commandId: 'orig-1',
    transportSeq: 4,
    deadlineMs: 900,
    wireCommand: { type: 'play' },
  });
  const stop = buildCommandAck('orig-2', {
    wireCommand: { type: 'stop', commandId: 'peer-abc' },
    transportSeq: 5,
    deadlineAt: null,
    createdAt: 1000,
  });
  assert.equal(stop.deadlineMs, null);
});
