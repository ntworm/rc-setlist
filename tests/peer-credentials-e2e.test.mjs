// Copyright © 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// A slave that forgets its master shuts that master out: the credentials the
// old master was handed stop working, its open link and phones are closed,
// and the next master is handed new ones.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as https from 'node:https';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { WebSocket } from 'ws';
import { clearExtensionContext, setExtensionContext } from '../src/context.ts';
import { startServer, stopServer } from '../src/index.ts';
import { setOwnPeerRole } from '../src/preferences.ts';
import { bridgeState } from '../src/runtime/bridge-state.ts';
import { resetPeerClaimState } from '../src/runtime/peer-claim.ts';
import { runPeerAction } from '../src/ui/peer-panel.ts';
import { delay, serverPort, waitFor } from './helpers/peer-e2e-node.mjs';

let storageDir = '';

before(async () => {
  storageDir = fs.mkdtempSync(path.join(tmpdir(), 'rc-credentials-'));
  setExtensionContext({
    environment: { storageDirectory: storageDir },
    application: { song: { handle: { id: 7 }, tempo: 120, cuePoints: [] } },
  });
  await startServer({ port: 0, skipOsc: true, skipProjectDetector: true });
  setOwnPeerRole('slave');
  resetPeerClaimState();
});

after(async () => {
  await stopServer();
  clearExtensionContext();
  fs.rmSync(storageDir, { recursive: true, force: true });
});

/** Claims this computer as a master would, and returns the credential it was handed. */
function claimNow() {
  return new Promise((resolve, reject) => {
    const request = https.request(
      {
        host: '127.0.0.1',
        port: serverPort(),
        path: '/peer/claim',
        method: 'POST',
        headers: { 'x-rc-setlist-claim': '1', 'Content-Length': '0' },
        rejectUnauthorized: false,
      },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => (body += chunk));
        response.on('end', () => resolve({ status: response.statusCode, body }));
      },
    );
    request.on('error', reject);
    request.end();
  });
}

/** Opens a socket with a credential and keeps every frame it receives. */
async function openWith(token) {
  const ws = new WebSocket(`wss://127.0.0.1:${serverPort()}/ws?token=${token}`, {
    rejectUnauthorized: false,
  });
  const frames = [];
  ws.on('message', (data) => frames.push(JSON.parse(data.toString())));
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  await delay(100);
  return { ws, frames };
}

/** Whether a socket the server took as a direct phone: it is not told its auth status. */
function treatedAsDirect(frames) {
  return !frames.some((frame) => frame.type === 'auth_status');
}

test('after the slave unpairs, the old credentials are refused and the next master gets new ones', async () => {
  const first = await claimNow();
  assert.equal(first.status, 200);
  const oldPeer = JSON.parse(first.body).peerToken;
  const oldDirect = bridgeState.directToken;
  assert.equal(oldPeer, bridgeState.peerToken);

  const link = await openWith(oldPeer);
  const phone = await openWith(oldDirect);
  assert.equal(bridgeState.wsServer.peerSockets().length, 1, 'the old master is linked');
  assert.equal(treatedAsDirect(phone.frames), true, 'the old phone came in straight');

  assert.deepEqual(await runPeerAction('peer-unpair', 'en'), { ok: true });
  const closed = await waitFor(
    () => link.ws.readyState === WebSocket.CLOSED && phone.ws.readyState === WebSocket.CLOSED,
  );
  assert.equal(closed, true, 'the old link and the old phone are closed');

  const second = await claimNow();
  assert.equal(second.status, 200, 'the unpaired slave may be claimed again');
  const newPeer = JSON.parse(second.body).peerToken;
  assert.notEqual(newPeer, oldPeer);
  assert.notEqual(bridgeState.directToken, oldDirect);

  const stale = await openWith(oldPeer);
  assert.equal(bridgeState.wsServer.peerSockets().length, 0, 'the old peer token is no peer');
  const stalePhone = await openWith(oldDirect);
  assert.equal(treatedAsDirect(stalePhone.frames), false, 'the old direct token is no phone');
  const fresh = await openWith(newPeer);
  assert.equal(bridgeState.wsServer.peerSockets().length, 1, 'the new master is linked');
  for (const socket of [stale, stalePhone, fresh]) socket.ws.terminate();
});

test('a credential left from before a claim is refused once the claim is let in', async () => {
  assert.deepEqual(await runPeerAction('peer-unpair', 'en'), { ok: true });
  const leftover = bridgeState.peerToken;
  const leftoverDirect = bridgeState.directToken;
  const claimed = await claimNow();
  assert.equal(claimed.status, 200);
  assert.notEqual(JSON.parse(claimed.body).peerToken, leftover, 'the claim got a new credential');
  const stale = await openWith(leftover);
  assert.equal(bridgeState.wsServer.peerSockets().length, 0, 'the leftover peer token is no peer');
  const stalePhone = await openWith(leftoverDirect);
  assert.equal(treatedAsDirect(stalePhone.frames), false, 'the leftover direct token is no phone');
  for (const socket of [stale, stalePhone]) socket.ws.terminate();
});

test('a slave that chooses Master also replaces its credentials', async () => {
  const before = bridgeState.peerToken;
  assert.deepEqual(await runPeerAction('peer-role:master', 'en'), { ok: true });
  assert.notEqual(bridgeState.peerToken, before);
  const stored = fs.readFileSync(path.join(storageDir, 'peer-token'), 'utf8').trim();
  assert.equal(stored, bridgeState.peerToken, 'the new credential is the one stored');
});

test('a master that never was a slave keeps its credentials when it unpairs', async () => {
  const before = bridgeState.peerToken;
  assert.deepEqual(await runPeerAction('peer-unpair', 'en'), { ok: true });
  assert.equal(bridgeState.peerToken, before);
});
