import * as http from 'node:http';
import type { TLSSocket } from 'node:tls';
import { URL as NodeURL } from 'node:url';
import { attemptPairing, CLAIM_HEADER } from '../runtime/pairing.js';
import { attemptPeerClaim, masterAddressOf } from '../runtime/peer-claim.js';
import { clearSlaveRole, readSlaveRole, writeSlaveRole } from '../preferences.js';
import { isStrictNonLoopbackIpv4, isValidScopedToken } from '../util/helpers.js';

let peerToken = '';
let directToken = '';
let directHost = '';

/**
 * How this computer replaces its credentials. Every pairing that is let in
 * gets new ones, so a credential handed out before (to a master of an older
 * pairing, or one left behind when a pairing was undone by an older version)
 * never works again. It is handed in at start, because the code that
 * replaces the credentials also sets the ones this module hands out.
 */
let rotateCredentials: (() => boolean) | null = null;

/** Sets how a pairing that is let in replaces the credentials of this computer. */
export function setCredentialRotator(rotate: (() => boolean) | null): void {
  rotateCredentials = rotate;
}

/** Sets the credential a paired computer is given when it pairs. */
export function setPeerToken(token: string): void {
  peerToken = token;
}

/** Sets the credential offered to direct phone clients during pairing. */
export function setDirectToken(token: string): void {
  directToken = isValidScopedToken(token) ? token : '';
}

/** Sets the TLS-covered LAN host offered to direct phone clients during pairing. */
export function setDirectHost(host: string): void {
  directHost = isStrictNonLoopbackIpv4(host) ? host : '';
}

const REFUSALS: Record<string, [number, string]> = {
  rate_limited: [429, 'too many attempts\n'],
  no_code: [404, 'not found\n'],
  rejected: [403, 'forbidden\n'],
};

function pairPayload(): { peerToken: string; directToken?: string; directHost?: string } {
  return {
    peerToken,
    ...(directToken && directToken !== peerToken ? { directToken } : {}),
    ...(directHost ? { directHost } : {}),
  };
}

/** Answers the pairing request of a computer that wants to be the peer. */
export function handlePeerPair(req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = new NodeURL(req.url ?? '', `http://${req.headers.host ?? 'localhost'}`);
  const code = url.searchParams.get('code');
  const encrypted = (req.socket as TLSSocket | undefined)?.encrypted === true;
  if (!code || !encrypted) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found\n');
    return;
  }
  const rawAddr = req.socket?.remoteAddress ?? 'unknown';
  const refusal = REFUSALS[attemptPairing(code, rawAddr).status];
  if (refusal) {
    res.writeHead(refusal[0], { 'Content-Type': 'text/plain' });
    res.end(refusal[1]);
    return;
  }
  answerPaired(res, rawAddr);
}

/**
 * Writes down the master that paired, replaces the credentials and hands it
 * the new ones.
 *
 * The role is written first: a role that could not be written is no pairing,
 * and nothing has been dropped yet, so the master this computer already has
 * keeps working. When the credentials then cannot be replaced, the role goes
 * back to what it was and nothing is handed out.
 */
function answerPaired(res: http.ServerResponse, rawAddr: string): void {
  const previous = readSlaveRole();
  const role = { masterAddress: masterAddressOf(rawAddr), pairedAt: new Date().toISOString() };
  if (!writeSlaveRole(role)) {
    refuse(res, 500, 'the pairing could not be stored on this computer\n');
    return;
  }
  if (rotateCredentials && !rotateCredentials()) {
    if (previous) writeSlaveRole(previous);
    else clearSlaveRole();
    refuse(res, 500, 'the credential could not be replaced on this computer\n');
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(pairPayload()));
}

function refuse(res: http.ServerResponse, status: number, text: string): void {
  res.writeHead(status, { 'Content-Type': 'text/plain' });
  res.end(text);
}

const CLAIM_REFUSALS: Record<string, [number, string]> = {
  rate_limited: [429, 'too many attempts\n'],
  not_claimable: [409, 'not claimable\n'],
  claimed: [403, 'forbidden\n'],
};

/**
 * Answers a master that claims this computer with a click.
 *
 * Only a POST over TLS that carries the claim header is a claim: anything
 * else is a route that does not exist. The answer to a claim that is let in
 * is the answer to a pairing.
 */
export function handlePeerClaim(req: http.IncomingMessage, res: http.ServerResponse): void {
  const encrypted = (req.socket as TLSSocket | undefined)?.encrypted === true;
  if (req.method !== 'POST' || !encrypted || req.headers[CLAIM_HEADER] !== '1') {
    refuse(res, 404, 'not found\n');
    return;
  }
  const rawAddr = req.socket?.remoteAddress ?? 'unknown';
  const refusal = CLAIM_REFUSALS[attemptPeerClaim(rawAddr, encrypted)];
  if (refusal) {
    refuse(res, refusal[0], refusal[1]);
    return;
  }
  answerPaired(res, rawAddr);
}
