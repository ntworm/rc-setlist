// Copyright © 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// The fingerprints that tell one computer from another.
//
// A pairing pins the certificate and the key of the computer that answered,
// and the link checks them again every time it connects. The certificate of
// this computer tells it from itself too.

import { createHash, X509Certificate } from 'node:crypto';
import type { TLSSocket } from 'node:tls';
import { httpsOptions } from '../server/cert.js';

/**
 * The SHA-256 fingerprint of a DER-encoded certificate.
 */
export function certificateFingerprint(raw: Buffer): string {
  return new X509Certificate(raw).fingerprint256;
}

/**
 * The fingerprint of the certificate a TLS socket was handed, or null when
 * the socket has none to offer.
 */
export function fingerprintFromSocket(socket: unknown): string | null {
  const tlsSocket = socket as TLSSocket | undefined;
  if (!tlsSocket || typeof tlsSocket.getPeerCertificate !== 'function') return null;
  const certificate = tlsSocket.getPeerCertificate(true) as { raw?: Buffer } | undefined;
  if (!certificate?.raw) return null;
  return certificateFingerprint(certificate.raw);
}

/**
 * The SHA-256 fingerprint of the public key a certificate carries.
 *
 * The pin follows the key and not the certificate: a certificate that is
 * issued again for a new address keeps its key, and the link has to survive
 * that. The format is the one of the certificate fingerprint.
 */
export function publicKeyPin(rawCertificateDer: Buffer): string {
  const spki = new X509Certificate(rawCertificateDer).publicKey.export({
    type: 'spki',
    format: 'der',
  });
  const digest = createHash('sha256').update(spki).digest('hex').toUpperCase();
  const pairs: string[] = [];
  for (let i = 0; i < digest.length; i += 2) pairs.push(digest.slice(i, i + 2));
  return pairs.join(':');
}

/**
 * The pin of the key a TLS socket was handed, or null when the socket has
 * no certificate to offer.
 */
export function publicKeyPinFromSocket(socket: unknown): string | null {
  const tlsSocket = socket as TLSSocket | undefined;
  if (!tlsSocket || typeof tlsSocket.getPeerCertificate !== 'function') return null;
  const certificate = tlsSocket.getPeerCertificate(true) as { raw?: Buffer } | undefined;
  if (!certificate?.raw) return null;
  try {
    return publicKeyPin(certificate.raw);
  } catch {
    return null;
  }
}

/**
 * The fingerprint of the certificate this computer serves with, or null when
 * it has none: a server that fell back to plain HTTP has no certificate.
 *
 * The certificate is what tells two computers apart, so it also tells this
 * computer from itself: an address that answers with this very certificate
 * is this very computer.
 */
export function ownCertificateFingerprint(): string | null {
  const cert = httpsOptions?.cert;
  if (!cert) return null;
  try {
    return certificateFingerprint(new X509Certificate(cert).raw);
  } catch {
    return null;
  }
}
