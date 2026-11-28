// Stops that miss a slave, protocol checks and the badge rule of the phone direct path.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeSocket, TARGETS, setup, statusOf, syncAll } from './peer-direct-fixtures.mjs';

test('a slave on another link protocol is never synced', () => {
  const { direct } = setup();
  direct.setTargets([TARGETS[0]]);
  const [a] = FakeSocket.all;
  a.open();
  a.receive({ type: 'handshake_ack', stateVersion: 1, linkProtocol: 1 });
  assert.equal(a.closed, true);
  assert.equal(direct.hasOpenDirectSocket(), false);
  assert.equal(
    a.sent.some((m) => m.type === 'sync_confirm'),
    false,
  );
});

test('a Stop the socket fails to write alarms for that slave', () => {
  const { direct, statuses } = setup();
  direct.setTargets(TARGETS);
  syncAll();
  const [, b] = FakeSocket.all;
  b.send = () => {
    throw new Error('socket closing');
  };
  const sent = direct.sendFallback('stop');
  assert.equal(sent.reached, 1);
  assert.equal(sent.unreached, 1);
  assert.equal(statusOf(statuses, sent.commandId, TARGETS[1].key), 'stop_unacked');
});

test('a slave on another protocol is tried again only every 60 s', () => {
  const { direct, timers } = setup();
  direct.setTargets([TARGETS[0]]);
  timers.pending.clear();
  const [a] = FakeSocket.all;
  a.open();
  a.receive({ type: 'handshake_ack', stateVersion: 1, linkProtocol: 1 });
  const retry = [...timers.pending.values()].find((t) => t.ms === 60_000);
  assert.ok(retry, 'the retry waits a minute');
});

test('Dual path also needs the master link to every slave', () => {
  const { direct } = setup();
  direct.setTargets(TARGETS, 2);
  syncAll();
  assert.equal(direct.pathSummary(true, true), 'dual');
  assert.equal(direct.pathSummary(true, false), 'single');
});
