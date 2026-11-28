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
  const direct = mod.createPeerDirect({
    WebSocketImpl: FakeSocket,
    protocol: 'https:',
    clientId: 'phone1',
    now: () => 1000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    onStatusChange: () => {
      changes += 1;
    },
    onCommandStatus: (p) => statuses.push(p),
  });
  return { mod, direct, timers, statuses, changes: () => changes };
}

function syncAll() {
  for (const s of FakeSocket.all) {
    s.open();
    s.receive({ type: 'handshake_ack', stateVersion: 7 });
  }
}

test('one socket per slave, handshake then sync_confirm, dual path only when all answer', () => {
  const { direct } = setup();
  direct.setTargets(TARGETS);
  assert.equal(FakeSocket.all.length, 2);
  assert.equal(FakeSocket.all[0].url, 'wss://10.0.0.2:4444/ws?token=tok-a');
  assert.equal(direct.pathSummary(true), 'single');
  FakeSocket.all[0].open();
  FakeSocket.all[0].receive({ type: 'handshake_ack', stateVersion: 7 });
  assert.deepEqual(
    FakeSocket.all[0].sent.map((m) => m.type),
    ['handshake', 'sync_confirm'],
  );
  assert.equal(direct.pathSummary(true), 'single');
  FakeSocket.all[1].open();
  FakeSocket.all[1].receive({ type: 'handshake_ack', stateVersion: 7 });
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
