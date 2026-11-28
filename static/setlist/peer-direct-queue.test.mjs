// Queued Stops, protocol checks and the badge rule of the phone direct path.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeSocket, TARGETS, setup, syncAll } from './peer-direct-fixtures.mjs';

test('a queued Stop is dropped by a newer Play or by the master taking the show back', () => {
  const { direct, timers } = setup();
  direct.setTargets(TARGETS);
  const [a, b] = FakeSocket.all;
  a.open();
  a.receive({ type: 'handshake_ack', stateVersion: 1, linkProtocol: 2 });
  direct.sendFallback('stop');
  direct.sendFallback('play');
  b.open();
  b.receive({ type: 'handshake_ack', stateVersion: 1, linkProtocol: 2 });
  assert.equal(
    b.sent.some((m) => m.type === 'stop'),
    false,
    'a Stop older than a Play never reaches the slave',
  );
  // The slave drops again, a Stop waits for it, then the master relays a Play.
  timers.pending.clear();
  b.drop();
  direct.sendFallback('stop');
  direct.forwardAck({
    commandId: 'm-1',
    transportSeq: 9,
    deadlineMs: 800,
    wireCommand: { type: 'play' },
  });
  const retry = [...timers.pending.values()].find((t) => t.ms === 1000);
  retry.fn();
  const c = FakeSocket.all.at(-1);
  assert.notEqual(c, b, 'the slave reconnects on a new socket');
  c.open();
  c.receive({ type: 'handshake_ack', stateVersion: 1, linkProtocol: 2 });
  assert.equal(
    c.sent.some((m) => m.type === 'stop'),
    false,
    'a master Play clears the queued Stop',
  );
});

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

test('a Stop the socket fails to write is queued for that slave', () => {
  const { direct } = setup();
  direct.setTargets(TARGETS);
  syncAll();
  const [, b] = FakeSocket.all;
  b.send = () => {
    throw new Error('socket closing');
  };
  const sent = direct.sendFallback('stop');
  assert.equal(sent.reached, 1);
  assert.equal(sent.watched, 2);
});

test('a queued Stop older than 30 s is dropped instead of stopping a slave late', () => {
  const { direct, clock } = setup();
  direct.setTargets([TARGETS[0]]);
  const [a] = FakeSocket.all;
  direct.sendFallback('stop');
  clock.t += 30_001;
  a.open();
  a.receive({ type: 'handshake_ack', stateVersion: 1, linkProtocol: 2 });
  assert.equal(
    a.sent.some((m) => m.type === 'stop'),
    false,
  );
  assert.equal(direct.hasOpenDirectSocket(), true);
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

test('a queued Stop is dropped when the slave ran a newer command meanwhile', () => {
  const { direct, timers } = setup();
  direct.setTargets([TARGETS[0]]);
  const [a] = FakeSocket.all;
  a.open();
  a.receive({ type: 'handshake_ack', stateVersion: 1, linkProtocol: 2, transportSeq: 4 });
  a.receive({ type: 'rtt_pong', t0: 1, transportSeq: 5 });
  timers.pending.clear();
  a.drop();
  direct.sendFallback('stop');
  const retry = [...timers.pending.values()].find((t) => t.ms === 1000);
  retry.fn();
  const b = FakeSocket.all.at(-1);
  b.open();
  // Another controller played through the master while this phone could not reach the slave.
  b.receive({ type: 'handshake_ack', stateVersion: 1, linkProtocol: 2, transportSeq: 6 });
  assert.equal(
    b.sent.some((m) => m.type === 'stop'),
    false,
    'a Stop older than what the slave ran is never sent',
  );
});

test('a queued Stop goes out when the slave ran nothing newer', () => {
  const { direct, timers } = setup();
  direct.setTargets([TARGETS[0]]);
  const [a] = FakeSocket.all;
  a.open();
  a.receive({ type: 'handshake_ack', stateVersion: 1, linkProtocol: 2, transportSeq: 5 });
  timers.pending.clear();
  a.drop();
  const sent = direct.sendFallback('stop');
  const retry = [...timers.pending.values()].find((t) => t.ms === 1000);
  retry.fn();
  const b = FakeSocket.all.at(-1);
  b.open();
  b.receive({ type: 'handshake_ack', stateVersion: 1, linkProtocol: 2, transportSeq: 5 });
  assert.equal(b.sent.find((m) => m.type === 'stop')?.commandId, sent.commandId);
});
