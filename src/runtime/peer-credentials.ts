// Copyright © 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// What a slave does when it stops being somebody's slave.
//
// Every pairing hands the master the peer credential and the direct
// credential of this computer, and they last until they are replaced. So
// forgetting the master is not enough: a master that was unpaired, or a
// stranger who claimed this computer first, would still hold a credential
// that opens the link. When the slave forgets its master it makes new
// credentials, stores them, and drops every link and phone that came in
// with the old ones. The next master is handed the new ones.
//
// Every pairing that is let in, by a click or by a code, also makes new
// credentials before it answers (see setCredentialRotator in http-peer), so a
// credential left from an older pairing never opens the link again.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { getExtensionContext } from '../context.js';
import { clearSlaveRole, readSlaveRole } from '../preferences.js';
import { setDirectToken, setPeerToken } from '../server/http-peer.js';
import { log } from '../util/log.js';
import { bridgeState } from './bridge-state.js';
import { getOrGenerateDirectToken } from './direct-token.js';
import { getOrGeneratePeerToken } from './pairing.js';
import { syncInboundSlaveRole } from './peer-inbound.js';

/** The folder the credentials live in, or null when there is none to write to. */
function credentialDir(): string | null {
  if (bridgeState.globalPersistenceDir) return bridgeState.globalPersistenceDir;
  const storage = getExtensionContext()?.environment.storageDirectory;
  if (!storage) return null;
  bridgeState.globalPersistenceDir = storage;
  return storage;
}

/** Removes one stored credential; a file that stays would bring it back. */
function removeCredential(dir: string, name: string): boolean {
  try {
    fs.rmSync(path.join(dir, name), { force: true });
    return true;
  } catch (err) {
    log.error('peer', 'Failed to remove an old credential.', {
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/**
 * Replaces the peer and the direct credentials of this computer, stores the
 * new ones, and closes every link and phone that used the old ones.
 *
 * Reports whether both credentials are new. When one could not be removed
 * from the disk nothing is replaced, so the old one is not kept half alive.
 */
export function rotatePeerCredentials(): boolean {
  const dir = credentialDir();
  if (!dir) return false;
  const oldPeer = bridgeState.peerToken;
  const oldDirect = bridgeState.directToken;
  if (!removeCredential(dir, 'peer-token') || !removeCredential(dir, 'direct-token')) return false;
  bridgeState.peerToken = getOrGeneratePeerToken();
  bridgeState.directToken = getOrGenerateDirectToken();
  setPeerToken(bridgeState.peerToken);
  setDirectToken(bridgeState.directToken);
  bridgeState.wsServer?.rotateScopedTokens(bridgeState.peerToken, bridgeState.directToken);
  const replaced = bridgeState.peerToken !== oldPeer && bridgeState.directToken !== oldDirect;
  log.info('peer', 'The peer and direct credentials were replaced.', { replaced });
  return replaced;
}

/**
 * Makes this computer nobody's slave: it forgets its master and, when it had
 * one, replaces the credentials that master was given.
 *
 * Reports whether the slave role is gone and the old credentials with it.
 */
export function forgetSlaveRole(): boolean {
  if (readSlaveRole() !== null && !rotatePeerCredentials()) return false;
  if (!clearSlaveRole()) return false;
  syncInboundSlaveRole();
  return true;
}
