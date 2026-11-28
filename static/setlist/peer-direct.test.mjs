import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

function loadModule() {
  const source = fs.readFileSync(path.join(here, 'peer-direct.js'), 'utf8');
  const context = { console, globalThis: null, setTimeout, clearTimeout };
  context.globalThis = context;
  vm.runInNewContext(source, context, { filename: 'peer-direct.js' });
  return context.RcPeerDirect;
}

class FakeSocket {
  static all = [];
  constructor(url) {
    this.url = url;
    this.sent = [];
    this.closed = false;
    FakeSocket.all.push(this);
  }
  send(text) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.();
  }
  receive(msg) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  drop() {
    this.onclose?.();
  }
}

function makeTimers() {
  const pending = new Map();
  let next = 1;
  return {
    setTimer: (fn, ms) => {
      const id = next++;
      pending.set(id, { fn, ms });
      return id;
    },
    clearTimer: (id) => pending.delete(id),
    fireAll() {
      const due = [...pending.entries()];
      pending.clear();
      for (const [, t] of due) t.fn();
    },
    pending,
  };
}

const TARGETS = [
  { key: '10.0.0.2:4444', host: '10.0.0.2', port: 4444, directToken: 'tok-a' },
  { key: '10.0.0.3:4444', host: '10.0.0.3', port: 4444, directToken: 'tok-b' },
];

function setup() {
  FakeSocket.all = [];
  const mod = loadModule();
  const timers = makeTimers();
  const statuses = [];
  let changes = 0;
  const clock = { t: 1000 };
  const direct = mod.createPeerDirect({
    WebSocketImpl: FakeSocket,
    protocol: 'https:',
    clientId: 'phone1',
    now: () => clock.t,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    onStatusChange: () => {
      changes += 1;
    },
    onCommandStatus: (p) => statuses.push(p),
  });
  return { mod, direct, timers, statuses, clock, changes: () => changes };
}

function syncAll() {
  for (const s of FakeSocket.all) {
    s.open();
    s.receive({ type: 'handshake_ack', stateVersion: 7, linkProtocol: 2 });
  }
}

test('one socket per slave, handshake then sync_confirm, dual path only when all answer', () => {
  const { direct } = setup();
  direct.setTargets(TARGETS);
  assert.equal(FakeSocket.all.length, 2);
  assert.equal(FakeSocket.all[0].url, 'wss://10.0.0.2:4444/ws?token=tok-a');
  assert.equal(direct.pathSummary(true), 'single');
  FakeSocket.all[0].open();
  FakeSocket.all[0].receive({ type: 'handshake_ack', stateVersion: 7, linkProtocol: 2 });
  assert.deepEqual(
    FakeSocket.all[0].sent.map((m) => m.type),
    ['handshake', 'sync_confirm'],
  );
  assert.equal(direct.pathSummary(true), 'single');
  FakeSocket.all[1].open();
  FakeSocket.all[1].receive({ type: 'handshake_ack', stateVersion: 7, linkProtocol: 2 });
  assert.equal(direct.pathSummary(true), 'dual');
  assert.equal(direct.pathSummary(false), 'single');
  assert.equal(direct.hasOpenDirectSocket(), true);
});

test('setTargets keeps unchanged sockets and closes removed or changed ones', () => {
  const { direct } = setup();
  direct.setTargets(TARGETS);
  const [a, b] = FakeSocket.all;
  direct.setTargets([TARGETS[0], { ...TARGETS[1], directToken: 'tok-b2' }]);
  assert.equal(a.closed, false);
  assert.equal(b.closed, true);
  assert.equal(FakeSocket.all.length, 3);
  direct.clearTargets();
  assert.equal(a.closed, true);
  assert.equal(direct.targetCount(), 0);
  assert.equal(direct.pathSummary(true), 'none');
});

test('readTargets drops malformed entries and IPv6 hosts are bracketed', () => {
  const { mod } = setup();
  const kept = mod.readTargets([
    TARGETS[0],
    { key: 'x', host: '', port: 1, directToken: 't' },
    { key: 'y', host: 'h', port: 70000, directToken: 't' },
    null,
  ]);
  assert.equal(kept.length, 1);
  assert.equal(mod.formatWsHost('fe80::1'), '[fe80::1]');
  assert.equal(mod.formatWsHost('10.0.0.2'), '10.0.0.2');
});

test('command_ack is repeated to every synced slave with the same id, seq and ttl', () => {
  const { direct } = setup();
  direct.setTargets(TARGETS);
  syncAll();
  const reached = direct.forwardAck({
    type: 'command_ack',
    commandId: 'cmd-1',
    transportSeq: 5,
    deadlineMs: 900,
    wireCommand: { type: 'jump_time', time: 32, section: true },
  });
  assert.equal(reached, 2);
  for (const s of FakeSocket.all) {
    assert.deepEqual(
      { ...s.sent.at(-1) },
      {
        type: 'jump_time',
        time: 32,
        section: true,
        commandId: 'cmd-1',
        ttlMs: 900,
        transportSeq: 5,
      },
    );
  }
});

test('a stop ack carries no ttl and no null fields', () => {
  const { mod } = setup();
  const frame = mod.buildDirectFrame({ type: 'stop' }, 'cmd-s', null, null);
  assert.deepEqual({ ...frame }, { type: 'stop', commandId: 'cmd-s' });
});

test('a direct confirmation feeds the health bar and covers a later master alert', () => {
  const { direct, statuses } = setup();
  direct.setTargets(TARGETS);
  syncAll();
  direct.forwardAck({
    commandId: 'cmd-2',
    transportSeq: 6,
    deadlineMs: 900,
    wireCommand: { type: 'play' },
  });
  FakeSocket.all[0].receive({ type: 'direct_ack', commandId: 'cmd-2', result: 'confirmed' });
  FakeSocket.all[1].receive({ type: 'direct_ack', commandId: 'cmd-2', result: 'expired' });
  assert.equal(statuses.length, 1, 'only the confirmation goes to the bar while the master is up');
  assert.equal(statuses[0].peerKey, TARGETS[0].key);
  assert.equal(statuses[0].commandType, 'play');
  assert.equal(statuses[0].status, 'confirmed');
  const masterAlert = { commandId: 'cmd-2', peerKey: TARGETS[0].key, status: 'expired' };
  assert.equal(direct.isAlertCoveredByDirect(masterAlert), true);
  assert.equal(direct.isAlertCoveredByDirect({ ...masterAlert, peerKey: TARGETS[1].key }), false);
  const filtered = direct.filterPeerAlerts({
    [TARGETS[0].key]: { commandId: 'cmd-2', status: 'expired' },
    [TARGETS[1].key]: { commandId: 'cmd-2', status: 'expired' },
  });
  assert.deepEqual(Object.keys(filtered), [TARGETS[1].key]);
});

test('with the master gone, stop goes straight to every slave and a silent slave alarms', () => {
  const { direct, statuses, timers } = setup();
  direct.setTargets(TARGETS);
  syncAll();
  timers.pending.clear();
  const sent = direct.sendFallback('stop');
  assert.equal(sent.reached, 2);
  for (const s of FakeSocket.all) {
    const frame = s.sent.at(-1);
    assert.equal(frame.type, 'stop');
    assert.equal(frame.commandId, sent.commandId);
    assert.equal('ttlMs' in frame, false);
    assert.equal('transportSeq' in frame, false);
  }
  FakeSocket.all[0].receive({ type: 'direct_ack', commandId: sent.commandId, result: 'confirmed' });
  timers.fireAll();
  const final = statuses.filter((p) => p.status !== 'pending');
  assert.deepEqual(
    final.map((p) => [p.peerKey, p.status]),
    [
      [TARGETS[0].key, 'confirmed'],
      [TARGETS[1].key, 'stop_unacked'],
    ],
  );
});

test('fallback play carries a short ttl; jump has no fallback', () => {
  const { direct } = setup();
  direct.setTargets(TARGETS);
  syncAll();
  const sent = direct.sendFallback('play');
  assert.equal(FakeSocket.all[0].sent.at(-1).ttlMs, 1000);
  assert.equal(sent.reached, 2);
  assert.equal(direct.sendFallback('jump'), null);
});

test('a dropped slave reconnects with backoff and leaves the dual path', () => {
  const { direct, timers } = setup();
  direct.setTargets(TARGETS);
  syncAll();
  assert.equal(direct.pathSummary(true), 'dual');
  timers.pending.clear();
  FakeSocket.all[1].drop();
  assert.equal(direct.pathSummary(true), 'single');
  const [retry] = [...timers.pending.values()];
  assert.equal(retry.ms, 1000);
  timers.fireAll();
  assert.equal(FakeSocket.all.length, 3);
  assert.equal(FakeSocket.all[2].url, 'wss://10.0.0.3:4444/ws?token=tok-b');
});

test('a following slave without a direct target keeps the badge on Single path only', () => {
  const { direct } = setup();
  direct.setTargets([TARGETS[0]], 2);
  syncAll();
  assert.equal(direct.pathSummary(true), 'single');
  direct.setTargets([], 1);
  assert.equal(direct.pathSummary(true), 'single', 'only a pre-1.3.0 slave: still one path');
  direct.setTargets([], 0);
  assert.equal(direct.pathSummary(true), 'none');
});

test('a master-down Stop waits for a slave whose socket is down, and alarms if it stays down', () => {
  const { direct, statuses, timers } = setup();
  direct.setTargets(TARGETS);
  const [a, b] = FakeSocket.all;
  a.open();
  a.receive({ type: 'handshake_ack', stateVersion: 1, linkProtocol: 2 });
  timers.pending.clear();
  const sent = direct.sendFallback('stop');
  assert.equal(sent.reached, 1);
  assert.equal(sent.watched, 2);
  assert.equal(b.sent.length, 0);
  b.open();
  b.receive({ type: 'handshake_ack', stateVersion: 1, linkProtocol: 2 });
  const flushed = b.sent.find((m) => m.type === 'stop');
  assert.equal(flushed?.commandId, sent.commandId, 'the queued Stop goes out on reconnect');
  a.receive({ type: 'direct_ack', commandId: sent.commandId, result: 'confirmed' });
  timers.fireAll();
  const final = statuses.filter((p) => p.commandId === sent.commandId && p.status !== 'pending');
  assert.deepEqual(
    final.map((p) => [p.peerKey, p.status]),
    [
      [TARGETS[0].key, 'confirmed'],
      [TARGETS[1].key, 'stop_unacked'],
    ],
  );
});

test('a fallback Stop the slave fails alarms; an Independent refusal does not', () => {
  const { direct, statuses } = setup();
  direct.setTargets(TARGETS);
  syncAll();
  const sent = direct.sendFallback('stop');
  FakeSocket.all[0].receive({
    type: 'direct_ack',
    commandId: sent.commandId,
    result: 'failed',
    reason: 'osc_unavailable',
  });
  FakeSocket.all[1].receive({
    type: 'direct_ack',
    commandId: sent.commandId,
    result: 'failed',
    reason: 'independent',
  });
  const final = statuses.filter((p) => p.status !== 'pending');
  assert.deepEqual(
    final.map((p) => [p.peerKey, p.status]),
    [[TARGETS[0].key, 'stop_unacked']],
  );
});

test('removing a target cancels its pending fallback alarm', () => {
  const { direct, statuses, timers } = setup();
  direct.setTargets(TARGETS);
  syncAll();
  direct.sendFallback('stop');
  direct.setTargets([TARGETS[0]]);
  timers.fireAll();
  const alarms = statuses.filter((p) => p.status === 'stop_unacked');
  assert.deepEqual(
    alarms.map((p) => p.peerKey),
    [TARGETS[0].key],
  );
});

test('a silent slave is dropped by the liveness ticker; a ping goes to each synced slave', () => {
  const { direct, timers, clock } = setup();
  direct.setTargets(TARGETS);
  syncAll();
  const [ticker] = [...timers.pending.entries()].find(([, t]) => t.ms === 2000);
  clock.t += 2000;
  FakeSocket.all[0].receive({ type: 'rtt_pong', t0: 1 });
  timers.pending.get(ticker).fn();
  assert.equal(FakeSocket.all[0].sent.at(-1).type, 'rtt_ping');
  clock.t += 6000;
  FakeSocket.all[0].receive({ type: 'rtt_pong', t0: 2 });
  const next = [...timers.pending.entries()].find(([id, t]) => t.ms === 2000 && id !== ticker);
  next[1].fn();
  assert.equal(FakeSocket.all[1].closed, true, 'slave that stopped answering is closed');
  assert.equal(FakeSocket.all[0].closed, false);
  assert.equal(direct.pathSummary(true), 'single');
});

test('a socket that never finishes its handshake is dropped after 5 s', () => {
  const { direct, timers, clock } = setup();
  direct.setTargets([TARGETS[0]]);
  FakeSocket.all[0].open();
  const [, ticker] = [...timers.pending.entries()].find(([, t]) => t.ms === 2000);
  clock.t += 5001;
  ticker.fn();
  assert.equal(FakeSocket.all[0].closed, true);
});

test('an ack that came back late is forwarded with the time left, or not at all', () => {
  const { direct, clock } = setup();
  direct.setTargets(TARGETS);
  syncAll();
  const id = direct.newCommandId();
  direct.noteSent(id);
  clock.t += 300;
  direct.forwardAck({
    commandId: id,
    transportSeq: 2,
    deadlineMs: 900,
    wireCommand: { type: 'play' },
  });
  assert.equal(FakeSocket.all[0].sent.at(-1).ttlMs, 600);
  const late = direct.newCommandId();
  direct.noteSent(late);
  clock.t += 1000;
  const reached = direct.forwardAck({
    commandId: late,
    transportSeq: 3,
    deadlineMs: 900,
    wireCommand: { type: 'play' },
  });
  assert.equal(reached, 0, 'an expired play is never repeated to the slaves');
  const stopId = direct.newCommandId();
  direct.noteSent(stopId);
  clock.t += 5000;
  assert.equal(
    direct.forwardAck({
      commandId: stopId,
      transportSeq: 4,
      deadlineMs: null,
      wireCommand: { type: 'stop' },
    }),
    2,
    'a stop has no deadline and always goes',
  );
});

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
