// Copyright (c) 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// One master, two slave processes and a controller phone: the master hands the
// phone its direct targets and a command_ack, the phone repeats the command
// straight to every slave, and every slave runs it exactly once.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import vm from 'node:vm';
import { WebSocket } from 'ws';
import { clearExtensionContext } from '../src/context.ts';
import { stopServer } from '../src/index.ts';
import { writePeerConfigs } from '../src/preferences.ts';
import { bridgeState } from '../src/runtime/bridge-state.ts';
import { pair } from '../src/runtime/pairing.ts';
import { resetPeerHealthTiming, setPeerHealthTiming } from '../src/runtime/peer-health.ts';
import {
  resetPeerLinkTiming,
  setPeerLinkTiming,
  startPeerLinks,
  stopPeerLink,
} from '../src/runtime/peer-link.ts';
import { peerCommandId } from '../src/runtime/peer-message.ts';
import {
  MAIN_CUES,
  collectJson,
  ipcRequest,
  openSocket,
  serverPort,
  setupMasterNode,
  spawnPeerChild,
  waitFor,
} from './helpers/peer-e2e-node.mjs';

const PHONE_ORIGIN = 'https://192.168.1.10:4444';
const PHONE_MODULE = path.join(import.meta.dirname, '..', 'static', 'setlist', 'peer-direct.js');
const PHONE_WIRE = path.join(import.meta.dirname, '..', 'static', 'setlist', 'peer-direct-wire.js');

/** The phone's direct-path module, as Stage Control loads it, on Node's WebSocket. */
function createPhoneModule(statuses) {
  const context = { setTimeout, clearTimeout, console, globalThis: null };
  context.globalThis = context;
  for (const file of [PHONE_WIRE, PHONE_MODULE]) {
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: path.basename(file) });
  }
  class NodePhoneSocket {
    constructor(url) {
      return new WebSocket(url, { rejectUnauthorized: false, headers: { origin: PHONE_ORIGIN } });
    }
  }
  return context.RcPeerDirect.createPeerDirect({
    WebSocketImpl: NodePhoneSocket,
    protocol: 'https:',
    clientId: 'e2e-phone',
    onCommandStatus: (payload) => statuses.push(payload),
  });
}

function statusOf(statuses, commandId, peerKey) {
  const final = statuses.filter(
    (p) => p.commandId === commandId && p.peerKey === peerKey && p.status !== 'pending',
  );
  return final.length > 0 ? final[final.length - 1].status : null;
}
const ctx = { slaves: [], phone: null, phoneMessages: [], direct: [] };

async function startSlave(index) {
  const dir = path.join(
    tmpdir(),
    `rc-direct-phone-${index}-${Math.random().toString(36).slice(2)}`,
  );
  fs.mkdirSync(dir, { recursive: true });
  const peer = spawnPeerChild(path.join(dir, 'osc.log'), dir);
  const ready = await peer.readyPromise;
  await ipcRequest(peer.child, { type: 'update_cues', cues: MAIN_CUES });
  return { dir, child: peer.child, ready };
}

async function connectPhone() {
  const ws = new WebSocket(
    `wss://127.0.0.1:${serverPort()}/ws?token=${encodeURIComponent(bridgeState.authToken)}`,
    { rejectUnauthorized: false },
  );
  const messages = collectJson(ws);
  await openSocket(ws);
  ws.send(JSON.stringify({ type: 'handshake', clientId: 'direct-phone' }));
  const ack = await waitFor(() => messages.find((m) => m.type === 'handshake_ack'), 5000);
  assert.ok(ack, 'phone handshake_ack');
  ws.send(JSON.stringify({ type: 'sync_confirm', stateVersion: ack.stateVersion }));
  return { ws, messages };
}

async function connectDirect(target) {
  const ws = new WebSocket(
    `wss://${target.host}:${target.port}/ws?token=${encodeURIComponent(target.directToken)}`,
    { rejectUnauthorized: false, headers: { origin: PHONE_ORIGIN } },
  );
  const messages = collectJson(ws);
  await openSocket(ws);
  ws.send(JSON.stringify({ type: 'handshake', clientId: 'direct-phone' }));
  const ack = await waitFor(() => messages.find((m) => m.type === 'handshake_ack'), 5000);
  assert.ok(ack, `direct handshake_ack from ${target.key}`);
  ws.send(JSON.stringify({ type: 'sync_confirm', stateVersion: ack.stateVersion }));
  return { ws, messages, key: target.key };
}

function latestTargets() {
  const frames = ctx.phoneMessages.filter((m) => m.type === 'direct_targets');
  return frames.length > 0 ? frames[frames.length - 1].targets : null;
}

async function executedCount(slave, commandId) {
  const res = await ipcRequest(slave.child, { type: 'get_executed_commands' }, 'executed_commands');
  return res.commands.filter((c) => c.commandId === commandId).length;
}

before(async () => {
  const timing = { heartbeatIntervalMs: 250, heartbeatLostMs: 1500, heartbeatDownMs: 4000 };
  setPeerHealthTiming(timing);
  setPeerLinkTiming({ reconnectBaseMs: 50, reconnectMaxMs: 150 });
  ctx.slaves = [await startSlave(1), await startSlave(2)];
  for (const slave of ctx.slaves) {
    await ipcRequest(slave.child, { type: 'set_health_timing', timing });
  }
  ctx.mainDir = path.join(tmpdir(), `rc-direct-phone-main-${Math.random().toString(36).slice(2)}`);
  fs.mkdirSync(ctx.mainDir, { recursive: true });
  await setupMasterNode(ctx.mainDir);
  const configs = [];
  for (const slave of ctx.slaves) {
    const paired = await pair('127.0.0.1', slave.ready.pairingCode, slave.ready.port);
    assert.equal(paired.ok, true);
    assert.ok(paired.config.directToken, 'pairing hands out a direct token');
    configs.push(paired.config);
  }
  writePeerConfigs(configs);
  startPeerLinks(configs);
  const up = await waitFor(
    () => (bridgeState.peerStatuses ?? []).filter((row) => row.connected === true).length === 2,
    10000,
  );
  assert.equal(up, true, 'master links to both slaves');
  const phone = await connectPhone();
  ctx.phone = phone.ws;
  ctx.phoneMessages = phone.messages;
});

after(async () => {
  for (const d of ctx.direct) d.ws.terminate();
  ctx.phone?.terminate();
  for (const slave of ctx.slaves) if (!slave.child.killed) slave.child.kill('SIGKILL');
  stopPeerLink();
  resetPeerHealthTiming();
  resetPeerLinkTiming();
  await stopServer();
  clearExtensionContext();
  for (const slave of ctx.slaves) fs.rmSync(slave.dir, { recursive: true, force: true });
  fs.rmSync(ctx.mainDir, { recursive: true, force: true });
});

test('the controller phone receives one direct target per paired slave', async () => {
  const targets = await waitFor(() => latestTargets()?.length === 2 && latestTargets(), 5000);
  assert.ok(targets, 'direct_targets lists both slaves');
  const frames = ctx.phoneMessages.filter((m) => m.type === 'direct_targets');
  assert.equal(frames.at(-1).followingCount, 2);
  const keys = targets.map((t) => t.key);
  assert.equal(new Set(keys).size, 2);
  for (const t of targets) {
    assert.equal(typeof t.directToken, 'string');
    assert.notEqual(t.directToken, bridgeState.authToken);
    assert.ok(t.port > 0);
  }
});

test('a phone play goes through the master and straight to both slaves, once each', async () => {
  const targets = latestTargets();
  ctx.direct = await Promise.all(targets.map((t) => connectDirect(t)));
  const commandId = 'direct-phone-play-1';
  ctx.phone.send(JSON.stringify({ type: 'play', commandId }));
  const ack = await waitFor(
    () => ctx.phoneMessages.find((m) => m.type === 'command_ack' && m.commandId === commandId),
    3000,
  );
  assert.ok(ack, 'master answers the phone with a command_ack');
  assert.equal(ack.wireCommand.type, 'play');
  assert.equal('commandId' in ack.wireCommand, false);
  assert.equal(typeof ack.transportSeq, 'number');
  for (const d of ctx.direct) {
    d.ws.send(
      JSON.stringify({
        ...ack.wireCommand,
        commandId,
        ttlMs: ack.deadlineMs,
        transportSeq: ack.transportSeq,
      }),
    );
  }
  for (const d of ctx.direct) {
    const directAck = await waitFor(
      () => d.messages.find((m) => m.type === 'direct_ack' && m.commandId === commandId),
      3000,
    );
    assert.ok(directAck, `direct_ack from ${d.key}`);
    assert.equal(directAck.result, 'confirmed');
  }
  for (const t of targets) {
    const relayed = await waitFor(
      () =>
        ctx.phoneMessages.find(
          (m) =>
            m.type === 'peer_command_status' &&
            m.commandId === commandId &&
            m.peerKey === t.key &&
            m.status === 'confirmed',
        ),
      3000,
    );
    assert.ok(relayed, `the master relay also confirmed the play on ${t.key}`);
  }
  const id = peerCommandId(commandId);
  await waitFor(async () => {
    const counts = await Promise.all(ctx.slaves.map((s) => executedCount(s, id)));
    return counts.every((c) => c >= 1);
  }, 3000);
  await new Promise((resolve) => setTimeout(resolve, 300));
  for (const slave of ctx.slaves) {
    assert.equal(await executedCount(slave, id), 1, 'each slave runs the play exactly once');
  }
});

test('a direct socket answers the liveness ping', async () => {
  const d = ctx.direct[0];
  d.ws.send(JSON.stringify({ type: 'rtt_ping', t0: 42 }));
  const pong = await waitFor(() => d.messages.find((m) => m.type === 'rtt_pong'), 3000);
  assert.equal(pong?.t0, 42);
});

test('a read-only page gets no direct targets', async () => {
  const ws = new WebSocket(`wss://127.0.0.1:${serverPort()}/ws`, { rejectUnauthorized: false });
  const messages = collectJson(ws);
  await openSocket(ws);
  ws.send(JSON.stringify({ type: 'handshake', clientId: 'read-only-phone' }));
  await waitFor(() => messages.find((m) => m.type === 'handshake_ack'), 5000);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(
    messages.some((m) => m.type === 'direct_targets' || m.type === 'command_ack'),
    false,
  );
  ws.terminate();
});

test('the phone module repeats a master-acked play to both slaves, once each', async () => {
  const targets = latestTargets();
  ctx.statuses = [];
  ctx.phoneModule = createPhoneModule(ctx.statuses);
  ctx.phone.on('message', (data) => {
    const msg = JSON.parse(String(data));
    if (msg.type === 'command_ack') ctx.phoneModule.forwardAck(msg);
  });
  ctx.phoneModule.setTargets(targets, 2);
  const synced = await waitFor(() => ctx.phoneModule.pathSummary(true) === 'dual', 8000);
  assert.equal(synced, true, 'the module syncs a direct socket with each slave');
  const commandId = ctx.phoneModule.newCommandId();
  ctx.phoneModule.noteSent(commandId);
  ctx.phone.send(JSON.stringify({ type: 'play', commandId }));
  for (const t of targets) {
    const status = await waitFor(() => statusOf(ctx.statuses, commandId, t.key), 3000);
    assert.equal(status, 'confirmed', `direct confirmation from ${t.key}`);
  }
  const id = peerCommandId(commandId);
  await new Promise((resolve) => setTimeout(resolve, 300));
  for (const slave of ctx.slaves) {
    assert.equal(await executedCount(slave, id), 1, 'each slave runs the play exactly once');
  }
});

test('with the master gone, a direct stop reaches the live slave and the dead one alarms', async () => {
  const targets = latestTargets();
  // The master really goes away: its links and its server stop.
  ctx.phone.terminate();
  stopPeerLink();
  await stopServer();
  // One slave dies too, without a goodbye.
  const dead = ctx.slaves[1];
  const deadKey = targets.find((t) => t.port === dead.ready.port).key;
  const liveKey = targets.find((t) => t.key !== deadKey).key;
  dead.child.kill('SIGKILL');
  const sent = ctx.phoneModule.sendFallback('stop');
  assert.ok(sent, 'the fallback Stop goes out');
  const live = await waitFor(() => statusOf(ctx.statuses, sent.commandId, liveKey), 3000);
  assert.equal(live, 'confirmed', 'the live slave confirms the direct Stop');
  const alarm = await waitFor(() => statusOf(ctx.statuses, sent.commandId, deadKey), 4000);
  assert.equal(alarm, 'stop_unacked', 'the dead slave raises SLAVE STILL NOT STOPPED');
  const liveSlave = ctx.slaves.find((s) => s !== dead);
  assert.equal(await executedCount(liveSlave, peerCommandId(sent.commandId)), 1);
  ctx.phoneModule.clearTargets();
});
