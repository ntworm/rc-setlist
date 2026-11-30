// Copyright © 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// Why a pairing did not happen, in the two languages the panel speaks.

import type { UiLocale } from '../preferences.js';

/** Why a pairing was refused, in the two languages the panel speaks. */
const FAILURE_TEXT: Record<string, Record<UiLocale, string>> = {
  self: {
    en: 'that address is this computer: type the IP of the second computer',
    'pt-BR': 'esse endereço é deste computador: digite o IP do segundo computador',
  },
  no_code: {
    en: 'that computer has no active pairing code',
    'pt-BR': 'aquele computador não tem código de pareamento ativo',
  },
  refused: {
    en: 'the computer refused the pairing code',
    'pt-BR': 'o computador recusou o código de pareamento',
  },
  timeout: {
    en: 'the request timed out',
    'pt-BR': 'a requisição expirou',
  },
  not_json: {
    en: 'the answer was not a pairing answer',
    'pt-BR': 'a resposta não foi uma resposta de pareamento',
  },
  no_token: {
    en: 'the answer carried no credential',
    'pt-BR': 'a resposta não trouxe a credencial',
  },
  no_certificate: {
    en: 'the computer presented no certificate',
    'pt-BR': 'o computador não apresentou certificado',
  },
  not_stored: {
    en: 'the pairing could not be stored',
    'pt-BR': 'o pareamento não pôde ser salvo',
  },
  not_stored_remote: {
    en: 'that computer could not store the pairing, so it kept its credential',
    'pt-BR': 'aquele computador não conseguiu salvar o pareamento, então ficou com a credencial',
  },
  not_claimable: {
    en: 'that computer is not waiting in Slave mode: choose Slave ON THAT computer first',
    'pt-BR':
      'aquele computador não está esperando em modo Slave: escolha Slave NAQUELE computador antes',
  },
  claimed: {
    en: 'that computer is already the slave of a master: on that computer choose Master, then Slave again',
    'pt-BR':
      'aquele computador já é slave de um master: naquele computador escolha Master e depois Slave de novo',
  },
  no_claim_route: {
    en: 'that computer cannot be paired by a click: update RC Setlist on it',
    'pt-BR': 'aquele computador não pode ser pareado com um clique: atualize o RC Setlist nele',
  },
  too_many: {
    en: 'too many attempts on that computer: wait a minute and try again',
    'pt-BR': 'tentativas demais naquele computador: espere um minuto e tente de novo',
  },
};

/** How a failure reported by the pairing exchange is recognised. */
const FAILURE_HINTS: ReadonlyArray<readonly [string, string]> = [
  ['is this computer', 'self'],
  ['no active code', 'no_code'],
  ['refused', 'refused'],
  ['timed out', 'timeout'],
  ['not JSON', 'not_json'],
  ['no peer token', 'no_token'],
  ['no certificate', 'no_certificate'],
  ['stored on that computer', 'not_stored_remote'],
  ['could not be stored', 'not_stored'],
  ['not waiting in Slave mode', 'not_claimable'],
  ['slave of a master', 'claimed'],
  ['paired by a click', 'no_claim_route'],
  ['too many attempts', 'too_many'],
];

/**
 * The sentence shown when a pairing was refused.
 */
export function pairFailureText(host: string, detail: string, locale: UiLocale): string {
  const hint = FAILURE_HINTS.find(([needle]) => detail.includes(needle));
  const entry = hint ? FAILURE_TEXT[hint[1]] : undefined;
  const reason = entry ? entry[locale] : detail;
  const templates: Record<UiLocale, string> = {
    en: `Could not pair with ${host}: ${reason}.`,
    'pt-BR': `Não foi possível parear com ${host}: ${reason}.`,
  };
  return templates[locale];
}

/**
 * The sentence shown when a computer in Slave mode is asked to pair another:
 * a slave waits to be paired, it does not pair.
 */
export function slaveModeRefusalText(locale: UiLocale): string {
  const templates: Record<UiLocale, string> = {
    en: 'This computer is in Slave mode, so it cannot pair other computers. Choose Master on this computer to pair them.',
    'pt-BR':
      'Este computador está em modo Slave, então não pode parear outros computadores. Escolha Master neste computador para pareá-los.',
  };
  return templates[locale];
}

/**
 * The sentence shown when a master with slaves of its own is asked to
 * become a slave.
 */
export function unpairSlavesFirstText(locale: UiLocale): string {
  const templates: Record<UiLocale, string> = {
    en: 'This computer still has slaves paired. Unpair them first, then choose Slave.',
    'pt-BR':
      'Este computador ainda tem slaves pareados. Desfaça esses pareamentos antes, depois escolha Slave.',
  };
  return templates[locale];
}

/**
 * The sentence shown when the role could not be stored or the pairing it
 * leaves behind could not be removed.
 */
export function roleNotStoredText(locale: UiLocale): string {
  const templates: Record<UiLocale, string> = {
    en: 'Could not change the role of this computer: the preference could not be stored.',
    'pt-BR': 'Não foi possível mudar o papel deste computador: a preferência não pôde ser salva.',
  };
  return templates[locale];
}

/**
 * The sentence shown when the typed address of a slave was not accepted.
 * It shows the address as it was read, so the operator sees what to fix.
 */
export function claimAddressRefusalText(address: string, locale: UiLocale): string {
  const read = address.slice(0, 64);
  const templates: Record<UiLocale, string> = {
    en: `That slave address was not accepted. Type a plain IP or host name, with or without the port (4444 by default). Read: "${read}".`,
    'pt-BR': `Esse endereço do slave não foi aceito. Digite um IP ou nome de host simples, com ou sem a porta (4444 por padrão). Lido: "${read}".`,
  };
  return templates[locale];
}
