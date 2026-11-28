// Copyright © 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// The one-shot code that lets a second computer claim the peer credential.
//
// The code is short enough to read over a table of gear, so it is also short
// enough to guess: it lives for ten minutes, works exactly once, dies after
// five wrong guesses, and the attempts that reach it are rate limited per
// address and in total. Every comparison is constant time, because the
// length of the guess must not leak through the time it takes to reject it.
//
// The exchange itself lives here too: the pairing answers with the peer
// credential and with the fingerprint of the certificate that answered, so
// the link can pin the computer it was paired with. A claim is the same
// exchange without the code, for a computer that waits in Slave mode.

import * as fs from 'node:fs';
import * as https from 'node:https';
import * as path from 'node:path';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { writePeerConfig, type PeerConfig } from '../preferences.js';
import { bridgeState } from './bridge-state.js';
import { syncInboundSlaveRole } from './peer-inbound.js';
import { createAttemptBudget } from './pairing-rate-limit.js';
import { isStrictNonLoopbackIpv4, isValidScopedToken } from '../util/helpers.js';
import { log } from '../util/log.js';
import { atomicWriteFileSync } from '../util/atomic-write.js';
import {
  fingerprintFromSocket,
  ownCertificateFingerprint,
  publicKeyPinFromSocket,
} from './peer-cert-pin.js';

export {
  certificateFingerprint,
  fingerprintFromSocket,
  publicKeyPin,
  publicKeyPinFromSocket,
} from './peer-cert-pin.js';

/** How long a pairing code stays usable. */
const PAIRING_CODE_TTL_MS = 10 * 60 * 1000;
/** Wrong guesses before the code is dead. */
const MAX_PAIRING_FAILURES = 5;

export type PairingAttemptStatus = 'accepted' | 'rejected' | 'rate_limited' | 'no_code';

export interface PairingAttempt {
  status: PairingAttemptStatus;
}

interface ActiveCode {
  code: string;
  expiresAt: number;
  failures: number;
}

let activeCode: ActiveCode | null = null;
/** The attempts spent on the code; the click has a budget of its own. */
const codeAttempts = createAttemptBudget();

/**
 * Compares two strings without leaking their contents through the time the
 * comparison takes. Both sides are hashed first so that two strings of
 * different lengths can still be compared without throwing.
 */
function constantTimeEquals(left: string, right: string): boolean {
  const leftDigest = createHash('sha256').update(left, 'utf8').digest();
  const rightDigest = createHash('sha256').update(right, 'utf8').digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

/**
 * Issues a fresh pairing code and makes it the only one that works.
 */
export function generatePairingCode(now: number = Date.now()): string {
  const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
  activeCode = { code, expiresAt: now + PAIRING_CODE_TTL_MS, failures: 0 };
  return code;
}

/**
 * Reports whether a pairing code is currently usable.
 */
export function hasActivePairingCode(now: number = Date.now()): boolean {
  return activeCode !== null && activeCode.expiresAt > now;
}

/**
 * The pairing code that is usable right now, or null when there is none.
 *
 * The panel redraws itself every time an action comes back, so it needs to
 * read the code that is already alive instead of asking for a new one: a
 * second code would kill the first, and the operator would be reading a
 * number that no longer opens the door.
 */
export function currentPairingCode(now: number = Date.now()): string | null {
  if (!activeCode || activeCode.expiresAt <= now) return null;
  return activeCode.code;
}

/**
 * Drops the pairing code without using it.
 */
export function clearPairingCode(): void {
  activeCode = null;
}

/**
 * Spends one pairing attempt.
 *
 * The rate limit is checked before the code itself, so a client that keeps
 * hammering a dead code still runs into the limit instead of getting an
 * unlimited stream of free answers.
 */
export function attemptPairing(
  candidate: string,
  ip: string,
  now: number = Date.now(),
): PairingAttempt {
  if (!codeAttempts.spend(ip, now)) return { status: 'rate_limited' };

  const code = activeCode;
  if (!code || code.expiresAt <= now) {
    activeCode = null;
    return { status: 'no_code' };
  }

  if (!constantTimeEquals(code.code, candidate)) {
    code.failures += 1;
    if (code.failures >= MAX_PAIRING_FAILURES) activeCode = null;
    return { status: 'rejected' };
  }

  activeCode = null;
  queueMicrotask(() => {
    syncInboundSlaveRole();
  });
  return { status: 'accepted' };
}

/**
 * Forgets every pairing code and every attempt counter.
 */
export function resetPairingState(): void {
  activeCode = null;
  codeAttempts.reset();
}

/** Reads a stored peer token; an empty string means there is none to keep. */
function readStoredPeerToken(tokenPath: string): string {
  try {
    if (fs.existsSync(tokenPath)) {
      const token = fs.readFileSync(tokenPath, 'utf8').replace(/\r?\n$/, '');
      if (
        isValidScopedToken(token) &&
        token !== bridgeState.authToken &&
        token !== bridgeState.directToken
      ) {
        return token;
      }
    }
  } catch (err) {
    log.error('peer', 'Failed to read the peer token.', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return '';
}

/**
 * Returns the credential a paired computer presents.
 *
 * It lives beside the security token and is a credential of its own: a
 * computer that holds it may run transport commands here and nothing else.
 * It is never the same string as the security token.
 */
export function getOrGeneratePeerToken(): string {
  const tokenPath = path.join(bridgeState.globalPersistenceDir, 'peer-token');
  const existing = readStoredPeerToken(tokenPath);
  if (existing) {
    // Failing to tighten the mode must not replace a token already paired.
    try {
      fs.chmodSync(tokenPath, 0o600);
    } catch (err) {
      log.error('peer', 'Failed to restrict the peer token file mode.', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return existing;
  }

  let token = randomBytes(16).toString('hex'); // 32 hex characters
  while (token === bridgeState.authToken || token === bridgeState.directToken) {
    token = randomBytes(16).toString('hex');
  }
  try {
    // A replaced file gets the mode too: the rename swaps in a new owner-only file.
    atomicWriteFileSync(tokenPath, token, { mode: 0o600 });
  } catch (err) {
    log.error('peer', 'Failed to write the peer token.', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return token;
}

export interface PairResult {
  ok: boolean;
  config?: PeerConfig;
  error?: string;
}

/** The port the paired computer's server listens on by default. */
export const DEFAULT_PEER_PORT = 4444;

interface PeerTokenResponse {
  ok: true;
  peerToken: string;
  fingerprint: string;
  keyPin: string | null;
  directFields: { directToken?: string; directHost?: string };
}

interface PeerTokenFailure {
  ok: false;
  error: string;
}

/**
 * How the credential is asked for: with the code the second computer shows,
 * or with a click on a second computer that waits in Slave mode.
 */
type PairingFlow = 'code' | 'claim';

/**
 * The header a claim carries. A page in a browser cannot send it to another
 * computer without asking that computer first, and the server never says
 * yes, so a page on the network cannot claim a computer on its own.
 */
export const CLAIM_HEADER = 'x-rc-setlist-claim';

/** The path, the method and the headers of one request for the credential. */
function requestShape(
  flow: PairingFlow,
  code: string,
): { path: string; method: string; headers?: Record<string, string> } {
  if (flow === 'claim') {
    return {
      path: '/peer/claim',
      method: 'POST',
      headers: { [CLAIM_HEADER]: '1', 'Content-Length': '0' },
    };
  }
  return { path: `/peer/pair?code=${encodeURIComponent(code)}`, method: 'GET' };
}

function requestPeerToken(
  host: string,
  port: number,
  flow: PairingFlow,
  code: string,
): Promise<PeerTokenResponse | PeerTokenFailure> {
  return new Promise((resolve) => {
    let finished = false;
    const finish = (result: PeerTokenResponse | PeerTokenFailure): void => {
      if (finished) return;
      finished = true;
      resolve(result);
    };
    const request = https.request(
      {
        host,
        port,
        ...requestShape(flow, code),
        rejectUnauthorized: false,
        timeout: 10_000,
      },
      (response) => {
        const fingerprint = fingerprintFromSocket(response.socket);
        const keyPin = publicKeyPinFromSocket(response.socket);
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          body += chunk;
        });
        response.on('end', () => {
          finish(readPairResponse(response.statusCode, flow, body, fingerprint, keyPin));
        });
        response.on('error', (err: Error) => {
          finish({ ok: false, error: err.message });
        });
        response.on('aborted', () => {
          finish({ ok: false, error: 'the pairing response was aborted' });
        });
      },
    );
    request.on('error', (err: Error) => {
      finish({ ok: false, error: err.message });
    });
    request.on('timeout', () => {
      request.destroy();
      finish({ ok: false, error: 'the pairing request timed out' });
    });
    request.end();
  });
}

/**
 * What a second computer means when it refuses a claim.
 *
 * A 404 comes from a computer that does not know the click yet: it pairs
 * with a code only.
 */
const CLAIM_REFUSALS: Readonly<Record<number, string>> = {
  404: 'that computer cannot be paired by a click',
  403: 'that computer is already the slave of a master',
  409: 'that computer is not waiting in Slave mode',
  429: 'too many attempts on that computer',
};

/**
 * The sentence a refusal carries.
 *
 * A 404 to a code is the second computer saying that it has no code alive:
 * the code is made on the second computer, so the operator has to press
 * Generate code over there. A 500 is the second computer saying that it
 * could not write the pairing down, so it kept the credential. Every other
 * refusal keeps its own wording.
 */
function refusalText(statusCode: number | undefined, flow: PairingFlow): string {
  const claimText = flow === 'claim' ? CLAIM_REFUSALS[statusCode ?? 0] : undefined;
  if (claimText) return claimText;
  if (flow === 'code' && statusCode === 404) return 'no active code on that computer';
  if (statusCode === 500) return 'the pairing could not be stored on that computer';
  return `the pairing request was refused (${statusCode ?? 'no answer'})`;
}

function readOptionalDirectFields(
  record: Record<string, unknown>,
  peerToken: string,
): { directToken?: string; directHost?: string } {
  const out: { directToken?: string; directHost?: string } = {};
  if (isValidScopedToken(record.directToken) && record.directToken !== peerToken) {
    out.directToken = record.directToken;
  }
  if (isStrictNonLoopbackIpv4(record.directHost)) {
    out.directHost = record.directHost;
  }
  return out;
}

function readPairResponse(
  statusCode: number | undefined,
  flow: PairingFlow,
  body: string,
  fingerprint: string | null,
  keyPin: string | null,
): PeerTokenResponse | PeerTokenFailure {
  if (statusCode !== 200) {
    return { ok: false, error: refusalText(statusCode, flow) };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { ok: false, error: 'the pairing answer was not JSON' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'the pairing answer carried no peer token' };
  }
  const record = parsed as Record<string, unknown>;
  const peerToken = record.peerToken;
  if (typeof peerToken !== 'string' || !peerToken) {
    return { ok: false, error: 'the pairing answer carried no peer token' };
  }
  if (!fingerprint) {
    return { ok: false, error: 'the paired computer presented no certificate' };
  }
  return {
    ok: true,
    peerToken,
    fingerprint,
    keyPin,
    directFields: readOptionalDirectFields(record, peerToken),
  };
}

/**
 * Pairs this computer with the one that holds the given host, and stores the
 * credential and the certificate fingerprint it answers with.
 */
export async function pair(
  host: string,
  code: string,
  port: number = DEFAULT_PEER_PORT,
): Promise<PairResult> {
  return await pairWith(host, port, 'code', code);
}

/**
 * Makes the computer that holds the given host the slave of this one, with
 * no code: the other computer waits in Slave mode and says yes to the first
 * master that asks. What it answers is stored the way a pairing is.
 */
export async function claim(host: string, port: number = DEFAULT_PEER_PORT): Promise<PairResult> {
  return await pairWith(host, port, 'claim', '');
}

/**
 * Asks for the credential one way or the other, and stores what came back.
 */
async function pairWith(
  host: string,
  port: number,
  flow: PairingFlow,
  code: string,
): Promise<PairResult> {
  try {
    const response = await requestPeerToken(host, port, flow, code);
    if (!response.ok) return { ok: false, error: response.error };
    const own = ownCertificateFingerprint();
    if (own !== null && own === response.fingerprint) {
      // The operator typed this computer's own address. The link would
      // point at itself, and every command would come back to this very
      // Live: the play would run twice and a jump would be armed twice.
      return { ok: false, error: 'that address is this computer' };
    }
    const config: PeerConfig = {
      host,
      port,
      peerToken: response.peerToken,
      fingerprint: response.fingerprint,
      ...response.directFields,
    };
    // The pin of the key travels with the pairing: a certificate that is
    // issued again keeps its key, and the link has to survive that.
    if (response.keyPin) config.keyPin = response.keyPin;
    if (!writePeerConfig(config)) {
      log.error('peer', 'The pairing could not be stored.');
      return { ok: false, error: 'the pairing could not be stored' };
    }
    return { ok: true, config };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
