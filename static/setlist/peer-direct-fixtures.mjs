// Shared fixtures of the phone direct-path unit tests.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export function loadModule() {
  const context = { console, globalThis: null, setTimeout, clearTimeout };
  context.globalThis = context;
  for (const file of ['peer-direct-wire.js', 'peer-direct.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(here, file), 'utf8'), context, { filename: file });
  }
  return context.RcPeerDirect;
}

export class FakeSocket {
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

export function makeTimers() {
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

export const TARGETS = [
  { key: '10.0.0.2:4444', host: '10.0.0.2', port: 4444, directToken: 'tok-a' },
  { key: '10.0.0.3:4444', host: '10.0.0.3', port: 4444, directToken: 'tok-b' },
];

export function setup() {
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

export function syncAll() {
  for (const s of FakeSocket.all) {
    s.open();
    s.receive({ type: 'handshake_ack', stateVersion: 7, linkProtocol: 2 });
  }
}

/** The last non-pending status the health bar got for one command on one slave. */
export function statusOf(statuses, commandId, peerKey) {
  const final = statuses.filter(
    (p) => p.commandId === commandId && p.peerKey === peerKey && p.status !== 'pending',
  );
  return final.length > 0 ? final[final.length - 1].status : null;
}
