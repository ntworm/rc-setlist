// Copyright © 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// Two real servers: the second one chose Slave, and the first one makes it
// its slave with one click, without a code. A third master that asks after
// that is refused.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as https from 'node:https';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { clearExtensionContext } from '../src/context.ts';
import { stopServer } from '../src/index.ts';
import { bridgeState } from '../src/runtime/bridge-state.ts';
import { stopPeerLink } from '../src/runtime/peer-link.ts';
import { readPeerConfigs } from '../src/preferences.ts';
import { runPeerAction } from '../src/ui/peer-panel.ts';
import { setupMasterNode, spawnPeerChild, waitFor } from './helpers/peer-e2e-node.mjs';

let mainStorageDir = '';
let childStorageDir = '';
let childProcess = null;
let childPort = 0;

before(async () => {
  mainStorageDir = fs.mkdtempSync(path.join(tmpdir(), 'rc-claim-main-'));
  childStorageDir = fs.mkdtempSync(path.join(tmpdir(), 'rc-claim-child-'));
  // The operator of the second computer chose Slave for it before Live started.
  fs.writeFileSync(path.join(childStorageDir, 'peer-own-role'), 'slave', 'utf8');
  const peer = spawnPeerChild(path.join(childStorageDir, 'child-osc.log'), childStorageDir);
  childProcess = peer.child;
  childPort = (await peer.readyPromise).port;
  await setupMasterNode(mainStorageDir);
});

after(async () => {
  try {
    childProcess?.kill('SIGKILL');
  } catch {
    // process already dead
  }
  stopPeerLink();
  await stopServer();
  clearExtensionContext();
  fs.rmSync(mainStorageDir, { recursive: true, force: true });
  fs.rmSync(childStorageDir, { recursive: true, force: true });
});

/** A claim as another master would send it, from the address given. */
function claimFrom(host, port) {
  return new Promise((resolve, reject) => {
    const request = https.request(
      {
        host,
        port,
        path: '/peer/claim',
        method: 'POST',
        headers: { 'x-rc-setlist-claim': '1', 'Content-Length': '0' },
        rejectUnauthorized: false,
      },
      (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode));
      },
    );
    request.on('error', reject);
    request.end();
  });
}

test('the master makes the waiting computer its slave with one click', async () => {
  const outcome = await runPeerAction(`peer-claim:127.0.0.1:${childPort}`, 'en');
  assert.deepEqual(outcome, { ok: true });
  const [config] = readPeerConfigs();
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.port, childPort);
  assert.ok(config.peerToken && config.fingerprint, 'the pairing is stored with its pin');
  const connected = await waitFor(() => bridgeState.peerStatus.connected === true, 10000);
  assert.equal(connected, true, 'the link to the slave comes up');
  const role = JSON.parse(fs.readFileSync(path.join(childStorageDir, 'peer-role.json'), 'utf8'));
  assert.equal(role.masterAddress, '127.0.0.1', 'the slave wrote its master down');
});

test('the same master is refused once its slave is paired', async () => {
  // The slave cannot tell its master from another computer that took its
  // address, so a paired slave refuses every claim.
  assert.equal(await claimFrom('127.0.0.1', childPort), 403);
});

test('a third master is refused once the slave has its master', async (t) => {
  // The other master is the same machine on its IPv6 loopback: the slave
  // sees another address, which is all that tells two masters apart.
  let status;
  try {
    status = await claimFrom('::1', childPort);
  } catch (err) {
    t.skip(`no IPv6 loopback here: ${err.code ?? err.message}`);
    return;
  }
  assert.equal(status, 403);
  const role = JSON.parse(fs.readFileSync(path.join(childStorageDir, 'peer-role.json'), 'utf8'));
  assert.equal(role.masterAddress, '127.0.0.1', 'the slave keeps its first master');
});
