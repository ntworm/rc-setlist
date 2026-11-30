// Copyright © 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// The pairing by click: each computer chooses its own role, a computer in
// Slave mode says so on the network, and the first master that claims it
// gets it with no code.
//
// The addresses of the tests come from the ranges that documentation uses
// (192.0.2.0 and 198.51.100.0).

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as https from 'node:https';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { clearExtensionContext, setExtensionContext } from '../src/context.ts';
import {
  getOwnPeerRole,
  readPeerConfigs,
  readSlaveRole,
  setOwnPeerRole,
  writePeerConfig,
  writeSlaveRole,
} from '../src/preferences.ts';
import {
  attemptPairing,
  claim,
  generatePairingCode,
  resetPairingState,
} from '../src/runtime/pairing.ts';
import { attemptPeerClaim, isClaimable, resetPeerClaimState } from '../src/runtime/peer-claim.ts';
import {
  buildAnnouncement,
  handleDiscoveryDatagram,
  listDiscoveredPeerEntries,
  stopPeerDiscovery,
} from '../src/runtime/peer-discovery.ts';
import { createHttpRequestListener, setPeerToken } from '../src/server/http.ts';
import { setCredentialRotator } from '../src/server/http-peer.ts';
import { pairFailureText } from '../src/ui/peer-pair-text.ts';
import {
  parsePeerAction,
  peerPanelModel,
  runPeerAction,
  sanitizePanelAction,
} from '../src/ui/peer-panel.ts';
import { makeTlsOptions } from './helpers/peer-link-harness.mjs';

const PEER_TOKEN = 'peer-token-for-the-claim-tests';
const NOW = 1_700_000_000_000;

/** A storage of its own for one test, with nothing chosen yet. */
function freshStorage(t) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'rc-claim-'));
  setExtensionContext({ environment: { storageDirectory: dir } });
  resetPairingState();
  resetPeerClaimState();
  t.after(() => {
    clearExtensionContext();
    resetPairingState();
    resetPeerClaimState();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

let tlsOptions = null;

/** A server of this computer over TLS, or over plain HTTP. */
async function startServer(t, secure = true) {
  setPeerToken(PEER_TOKEN);
  if (secure && !tlsOptions) tlsOptions = await makeTlsOptions();
  const server = secure
    ? https.createServer(tlsOptions, createHttpRequestListener())
    : http.createServer(createHttpRequestListener());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(() => resolve())));
  return server.address().port;
}

/** Sends a claim the way a master does, or a broken one. */
function send(port, { secure = true, method = 'POST', header = true } = {}) {
  const lib = secure ? https : http;
  return new Promise((resolve, reject) => {
    const request = lib.request(
      {
        host: '127.0.0.1',
        port,
        path: '/peer/claim',
        method,
        headers: header ? { 'x-rc-setlist-claim': '1', 'Content-Length': '0' } : {},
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

test('a computer is a master until its operator chooses Slave', (t) => {
  freshStorage(t);
  assert.equal(getOwnPeerRole(), 'master');
  assert.equal(setOwnPeerRole('boss'), false, 'only the two roles are stored');
  assert.equal(setOwnPeerRole('slave'), true);
  assert.equal(getOwnPeerRole(), 'slave', 'the choice survives a new read');
  assert.equal(setOwnPeerRole('master'), true);
  assert.equal(getOwnPeerRole(), 'master');
});

test('the announcement says claimable only for an unpaired slave over TLS', (t) => {
  freshStorage(t);
  assert.equal(buildAnnouncement(4444, true).claimable, undefined, 'a master is not claimable');
  setOwnPeerRole('slave');
  assert.equal(buildAnnouncement(4444, true).claimable, true);
  assert.equal(isClaimable(true), true);
  assert.equal(buildAnnouncement(4444, false).claimable, undefined, 'plain HTTP is not');
  writeSlaveRole({ masterAddress: '192.0.2.1', pairedAt: new Date(NOW).toISOString() });
  assert.equal(buildAnnouncement(4444, true).claimable, undefined, 'a paired slave is not');
  const said = JSON.stringify(buildAnnouncement(4444, true));
  assert.doesNotMatch(said, /token|code/i, 'no secret travels with it');
});

test('the reader keeps the claimable mark of each computer, and nothing else', () => {
  stopPeerDiscovery();
  const datagram = (extra) =>
    Buffer.from(
      JSON.stringify({ app: 'rc-setlist', v: 1, name: 'Studio', port: 4444, ...extra }),
      'utf8',
    );
  handleDiscoveryDatagram(datagram({ claimable: true }), '192.0.2.10', NOW);
  handleDiscoveryDatagram(datagram({ name: 'Other', claimable: 'yes' }), '192.0.2.11', NOW);
  const entries = listDiscoveredPeerEntries(NOW);
  const byHost = Object.fromEntries(entries.map((entry) => [entry.host, entry]));
  assert.equal(byHost['192.0.2.10'].claimable, true);
  assert.equal('claimable' in byHost['192.0.2.11'], false, 'only true counts');
  stopPeerDiscovery();
});

test('the claim route refuses a master, plain HTTP and a request that is not a claim', async (t) => {
  freshStorage(t);
  const port = await startServer(t);
  assert.equal((await send(port)).status, 409, 'a computer in Master mode is not claimable');
  setOwnPeerRole('slave');
  assert.equal((await send(port, { method: 'GET' })).status, 404);
  assert.equal((await send(port, { header: false })).status, 404, 'a page cannot send it');
  const plain = await startServer(t, false);
  assert.equal((await send(plain, { secure: false })).status, 404);
  assert.equal(readSlaveRole(), null, 'nothing was written down');
});

test('a computer in Slave mode answers the first claim like a pairing', async (t) => {
  freshStorage(t);
  setOwnPeerRole('slave');
  const port = await startServer(t);
  const answer = await send(port);
  assert.equal(answer.status, 200);
  assert.deepEqual(JSON.parse(answer.body), { peerToken: PEER_TOKEN });
  assert.equal(readSlaveRole()?.masterAddress, '127.0.0.1');
  assert.equal(isClaimable(true), false, 'a claimed slave stops saying it may be claimed');
  // An address proves nothing: once paired, the slave is claimed for everybody.
  assert.equal((await send(port)).status, 403, 'the same address is refused too');
});

test('a slave of another master refuses the claim', async (t) => {
  freshStorage(t);
  setOwnPeerRole('slave');
  writeSlaveRole({ masterAddress: '192.0.2.1', pairedAt: new Date(NOW).toISOString() });
  const port = await startServer(t);
  const answer = await send(port);
  assert.equal(answer.status, 403);
  assert.doesNotMatch(answer.body, /192\.0\.2\.1/, 'the master is not named');
  assert.equal(readSlaveRole()?.masterAddress, '192.0.2.1');
  assert.equal(attemptPeerClaim('::ffff:192.0.2.1', true, NOW), 'claimed');
});

test('the claim has a rate limit of its own', (t) => {
  freshStorage(t);
  setOwnPeerRole('slave');
  for (let i = 0; i < 5; i += 1) {
    assert.notEqual(attemptPeerClaim('198.51.100.7', false, NOW), 'rate_limited');
  }
  assert.equal(attemptPeerClaim('198.51.100.7', true, NOW), 'rate_limited');
  assert.equal(attemptPeerClaim('198.51.100.8', false, NOW), 'not_claimable');
  assert.notEqual(attemptPeerClaim('198.51.100.7', true, NOW + 61_000), 'rate_limited');
});

test('a flood of claims does not lock the code out, nor the other way round', (t) => {
  freshStorage(t);
  for (let i = 0; i < 20; i += 1) attemptPeerClaim(`198.51.100.${i + 1}`, false, NOW);
  assert.equal(attemptPeerClaim('198.51.100.99', false, NOW), 'rate_limited', 'claims are spent');
  const code = generatePairingCode(NOW);
  assert.equal(attemptPairing(code, '198.51.100.1', NOW).status, 'accepted');
  resetPeerClaimState();
  for (let i = 0; i < 20; i += 1) attemptPairing('000000', `192.0.2.${i + 1}`, NOW);
  assert.equal(attemptPairing('000000', '192.0.2.99', NOW).status, 'rate_limited');
  assert.equal(
    attemptPeerClaim('192.0.2.99', false, NOW),
    'not_claimable',
    'the click still answers',
  );
});

test('a pairing the slave cannot write down hands out no credential', async (t) => {
  const dir = freshStorage(t);
  setOwnPeerRole('slave');
  // The role file is a folder: it cannot be read, and it cannot be written.
  fs.mkdirSync(path.join(dir, 'peer-role.json'));
  const port = await startServer(t);
  const claimed = await send(port);
  assert.equal(claimed.status, 500);
  assert.doesNotMatch(claimed.body, new RegExp(PEER_TOKEN));
  const code = generatePairingCode();
  const paired = await new Promise((resolve, reject) => {
    const request = https.request(
      { host: '127.0.0.1', port, path: `/peer/pair?code=${code}`, rejectUnauthorized: false },
      (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode));
      },
    );
    request.on('error', reject);
    request.end();
  });
  assert.equal(paired, 500);
  setOwnPeerRole('master');
  const refused = await claim('127.0.0.1', port);
  assert.match(pairFailureText('h', refused.error, 'en'), /not waiting in Slave mode/);
  const texts = ['the pairing could not be stored on that computer'];
  assert.match(pairFailureText('h', texts[0], 'en'), /could not store the pairing/);
  assert.match(pairFailureText('h', texts[0], 'pt-BR'), /não conseguiu salvar/);
});

test('a claim whose credentials cannot be replaced hands out nothing and pairs nobody', async (t) => {
  freshStorage(t);
  setOwnPeerRole('slave');
  const port = await startServer(t);
  setCredentialRotator(() => false);
  t.after(() => setCredentialRotator(null));
  const answer = await send(port);
  assert.equal(answer.status, 500);
  assert.doesNotMatch(answer.body, new RegExp(PEER_TOKEN));
  assert.equal(readSlaveRole(), null, 'the role went back to nobody');
  assert.equal(isClaimable(true), true, 'the slave still waits for a master');
});

test('the master reads every refusal of a claim in its language', async (t) => {
  freshStorage(t);
  const port = await startServer(t);
  const refused = await claim('127.0.0.1', port);
  assert.equal(refused.ok, false);
  assert.match(pairFailureText('h', refused.error, 'en'), /not waiting in Slave mode/);
  assert.match(pairFailureText('h', refused.error, 'pt-BR'), /não está esperando em modo Slave/);
  setOwnPeerRole('slave');
  writeSlaveRole({ masterAddress: '192.0.2.1', pairedAt: new Date(NOW).toISOString() });
  const claimed = await claim('127.0.0.1', port);
  assert.match(pairFailureText('h', claimed.error, 'en'), /slave of a master: on that computer/);
  assert.match(pairFailureText('h', claimed.error, 'pt-BR'), /já é slave de um master/);
  assert.deepEqual(readPeerConfigs(), [], 'a refusal stores nothing');
  const texts = [
    'that computer cannot be paired by a click',
    'too many attempts on that computer',
  ].map((detail) => pairFailureText('h', detail, 'pt-BR'));
  assert.match(texts[0], /atualize o RC Setlist nele/);
  assert.match(texts[1], /espere um minuto/);
});

test('the panel reads the role and claim actions and keeps the address out of the log', () => {
  assert.deepEqual(parsePeerAction('peer-role:slave'), { kind: 'role', role: 'slave' });
  assert.deepEqual(parsePeerAction('peer-role:master'), { kind: 'role', role: 'master' });
  assert.equal(parsePeerAction('peer-role:boss'), null);
  assert.deepEqual(parsePeerAction('peer-claim:192.0.2.20:4444'), {
    kind: 'claim',
    host: '192.0.2.20',
    port: 4444,
  });
  for (const bad of ['peer-claim:bad host:4444', 'peer-claim:192.0.2.20:70000', 'peer-claim:']) {
    assert.equal(parsePeerAction(bad), null, bad);
  }
  assert.equal(sanitizePanelAction('peer-claim:192.0.2.20:4444'), 'peer-claim');
  assert.equal(sanitizePanelAction('peer-role:slave'), 'peer-role');
});

test('a computer in Slave mode refuses to pair or claim another', async (t) => {
  freshStorage(t);
  setOwnPeerRole('slave');
  const pairing = await runPeerAction('peer-pair:192.0.2.20:123456', 'en');
  assert.equal(pairing.ok, false);
  assert.match(pairing.message, /Slave mode/);
  const claiming = await runPeerAction('peer-claim:192.0.2.20:4444', 'pt-BR');
  assert.equal(claiming.ok, false);
  assert.match(claiming.message, /modo Slave/);
  assert.deepEqual(readPeerConfigs(), []);
  assert.equal(peerPanelModel({ locale: 'en' }).ownRole, 'slave');
});

test('a master with slaves of its own cannot become a slave', async (t) => {
  freshStorage(t);
  writePeerConfig({ host: '192.0.2.30', port: 4444, peerToken: 'x'.repeat(32), fingerprint: 'F' });
  const outcome = await runPeerAction('peer-role:slave', 'en');
  assert.equal(outcome.ok, false);
  assert.match(outcome.message, /Unpair them first/);
  assert.equal(getOwnPeerRole(), 'master');
  assert.equal(readPeerConfigs().length, 1, 'the pairings stay');
});

test('a master without slaves becomes a slave, and back to master it is nobody slave', async (t) => {
  freshStorage(t);
  assert.deepEqual(await runPeerAction('peer-role:master', 'en'), { ok: true });
  assert.deepEqual(await runPeerAction('peer-role:slave', 'en'), { ok: true });
  assert.equal(getOwnPeerRole(), 'slave');
  writeSlaveRole({ masterAddress: '192.0.2.1', pairedAt: new Date(NOW).toISOString() });
  assert.deepEqual(await runPeerAction('peer-role:master', 'en'), { ok: true });
  assert.equal(getOwnPeerRole(), 'master');
  assert.equal(readSlaveRole(), null, 'the slave forgot its master');
});

test('a master paired as a slave with a code stays paired when Master is chosen again', async (t) => {
  freshStorage(t);
  writeSlaveRole({ masterAddress: '192.0.2.1', pairedAt: new Date(NOW).toISOString() });
  assert.deepEqual(await runPeerAction('peer-role:master', 'en'), { ok: true });
  assert.equal(readSlaveRole()?.masterAddress, '192.0.2.1');
});

test('a typed slave address is read the way the operator meant it', () => {
  const claimOf = (host, port) => ({ kind: 'claim', host, port });
  const forms = [
    ['peer-claim:https://192.0.2.20', claimOf('192.0.2.20', 4444)],
    ['peer-claim:http://192.0.2.20:4450/', claimOf('192.0.2.20', 4450)],
    ['peer-claim:192.0.2.20/', claimOf('192.0.2.20', 4444)],
    ['peer-claim:192.0.2.20:', claimOf('192.0.2.20', 4444)],
    ['peer-claim:  HTTPS://Studio.Local:4446  ', claimOf('studio.local', 4446)],
    ['peer-claim:\uff11\uff19\uff12.0.2.20', claimOf('192.0.2.20', 4444)],
  ];
  for (const [action, expected] of forms) {
    assert.deepEqual(parsePeerAction(action), expected, action);
  }
});

test('a typed slave address that is refused says so, with the address read', async (t) => {
  freshStorage(t);
  const cases = [
    ['peer-claim:', ''],
    ['peer-claim:bad host', 'bad host'],
    ['peer-claim:ftp://192.0.2.20', 'ftp://192.0.2.20'],
    ['peer-claim:https://192.0.2.20/path', '192.0.2.20/path'],
    ['peer-claim:192.0.2.20:70000', '192.0.2.20:70000'],
    ['peer-claim:192.0.2.256', '192.0.2.256'],
  ];
  for (const [action, read] of cases) {
    const english = await runPeerAction(action, 'en');
    assert.equal(english.ok, false, action);
    assert.match(english.message, /^That slave address was not accepted\./, action);
    assert.ok(english.message.includes(`Read: "${read}".`), `${action}: ${english.message}`);
    const portuguese = await runPeerAction(action, 'pt-BR');
    assert.match(portuguese.message, /^Esse endereço do slave não foi aceito\./, action);
    assert.doesNotMatch(english.message + portuguese.message, /code|código/i);
  }
  assert.deepEqual(readPeerConfigs(), []);
});

test('a typed slave address with a scheme and a slash reaches that host and port', async (t) => {
  freshStorage(t);
  const port = await startServer(t);
  // This computer is a master, so the claim reaches the server and is
  // refused there: the refusal names the host the claim went to.
  const outcome = await runPeerAction(`peer-claim:https://127.0.0.1:${port}/`, 'en');
  assert.equal(outcome.ok, false);
  assert.match(outcome.message, /^Could not pair with 127\.0\.0\.1: .*not waiting in Slave mode/);
});
