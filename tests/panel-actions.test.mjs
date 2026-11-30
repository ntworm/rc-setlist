// Copyright © 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// Every action the panel can send, read out of its own scripts, against the
// two stages of the extension that read it: the envelope, then the module
// that runs it. A call the test cannot read, an action either stage would
// discard, or a malformed action the operator would never hear about fails
// the suite.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { decodePanelEnvelope, isKnownAction } from '../src/ui/panel-session.ts';
import { isSetlistAction } from '../src/ui/panel-setlists.ts';
import { parsePeerAction, runPeerAction } from '../src/ui/peer-panel.ts';
import { showPanelDialog } from '../src/ui/panel.ts';

const PANEL_DIR = path.join(process.cwd(), 'static', 'panel');

/**
 * What each action the panel builds from a template stands for, filled in,
 * and one malformed filling of it that must be refused.
 */
const TEMPLATE_SAMPLES = {
  'peer-role:*': { valid: ['peer-role:master', 'peer-role:slave'], malformed: ['peer-role:boss'] },
  'peer-claim:*': {
    valid: ['peer-claim:192.168.1.50', 'peer-claim:192.168.1.50:4444'],
    malformed: ['peer-claim:bad host', 'peer-claim:https://192.168.1.50/x'],
  },
  'peer-claim:*:*': {
    valid: ['peer-claim:192.168.1.50:4444'],
    malformed: ['peer-claim:192.168.1.50:70000'],
  },
  'peer-ack:*': {
    valid: ['peer-ack:192.168.1.5:4444', 'peer-ack:inbound:master'],
    malformed: ['peer-ack:bad key'],
  },
  'peer-unpair:*:*': {
    valid: ['peer-unpair:192.168.1.5:4444'],
    malformed: ['peer-unpair:192.168.1.5:port'],
  },
  'set-follow-mode:*': {
    valid: ['set-follow-mode:follow', 'set-follow-mode:transport', 'set-follow-mode:independent'],
    malformed: ['set-follow-mode:loud'],
  },
  'set-language:*': {
    valid: ['set-language:en', 'set-language:pt-BR'],
    malformed: ['set-language:fr'],
  },
};

/** What the panel sends from a variable, by the name of the variable. */
const VARIABLE_SAMPLES = {
  unpairAction: { valid: ['peer-unpair', 'peer-unpair:192.168.1.5:4444'], malformed: [] },
};

/** The actions panel.ts runs by itself, with no module of their own. */
const PANEL_OWN_ACTIONS = new Set([
  'close',
  'start',
  'stop',
  'restart',
  'diagnose-osc',
  'toggle-auto-start',
  'toggle-write-tempo',
  'refresh',
  'select-address',
]);

/** The closing character of each opening one the argument reader tracks. */
const CLOSERS = { '(': ')', '[': ']', '{': '}' };

/** The end of a quoted string or a template that starts at `start`. */
function skipQuoted(source, start) {
  const quote = source[start];
  let index = start + 1;
  while (index < source.length && source[index] !== quote) {
    if (source[index] === '\\') index += 1;
    else if (quote === '`' && source.startsWith('${', index)) {
      index = skipNested(source, index + 1) - 1;
    }
    index += 1;
  }
  return index + 1;
}

/** The end of the bracketed part that starts at `start`. */
function skipNested(source, start) {
  const stack = [CLOSERS[source[start]]];
  let index = start + 1;
  while (index < source.length && stack.length) {
    const char = source[index];
    if (char === "'" || char === '"' || char === '`') {
      index = skipQuoted(source, index);
      continue;
    }
    if (CLOSERS[char]) stack.push(CLOSERS[char]);
    else if (char === stack[stack.length - 1]) stack.pop();
    index += 1;
  }
  return index;
}

/** The text of the first argument of the call whose `(` sits at `open`. */
function firstArgument(source, open) {
  let index = open + 1;
  while (index < source.length) {
    const char = source[index];
    if (char === ',' || char === ')') break;
    if (char === "'" || char === '"' || char === '`') index = skipQuoted(source, index);
    else if (CLOSERS[char]) index = skipNested(source, index);
    else index += 1;
  }
  return source.slice(open + 1, index).trim();
}

/** The key of one piece of a concatenation: its text, or `*`. */
function pieceKey(piece) {
  const quoted = /^(['"])((?:(?!\1)[^\\])*)\1$/.exec(piece);
  if (quoted) return quoted[2];
  const template = /^`([^`]*)`$/.exec(piece);
  if (template) return template[1].replace(/\$\{[^}]*\}/g, '*');
  return '*';
}

/**
 * What one first argument of sendAction is: a literal, a template, a
 * concatenation or a variable, or null when the test cannot read it.
 */
function classify(argument) {
  const literal = /^(['"])((?:(?!\1)[^\\])*)\1$/.exec(argument);
  if (literal) return { kind: 'literal', key: literal[2] };
  const template = /^`([^`]*)`$/.exec(argument);
  if (template) return { kind: 'template', key: template[1].replace(/\$\{[^}]*\}/g, '*') };
  if (/^[A-Za-z_$][\w$.]*$/.test(argument)) return { kind: 'variable', key: argument };
  if (argument.includes('+')) {
    const key = argument
      .split('+')
      .map((piece) => pieceKey(piece.trim()))
      .join('')
      .replace(/\*+/g, '*');
    return { kind: 'template', key };
  }
  return null;
}

/** Every call of sendAction in the panel scripts, with its first argument. */
function sendActionCalls() {
  const calls = [];
  let occurrences = 0;
  for (const name of fs.readdirSync(PANEL_DIR).filter((one) => one.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(PANEL_DIR, name), 'utf8');
    for (const match of source.matchAll(/\bsendAction\s*\(/g)) {
      occurrences += 1;
      const before = source.slice(Math.max(0, match.index - 9), match.index);
      // The shell's own definition is not a call.
      if (before.endsWith('function ')) {
        occurrences -= 1;
        continue;
      }
      const open = match.index + match[0].length - 1;
      calls.push({ name, argument: firstArgument(source, open) });
    }
  }
  return { calls, occurrences };
}

/** The buttons of the page that carry their action in data-rc-action. */
function buttonActions() {
  const html = fs.readFileSync(path.join(PANEL_DIR, 'index.html'), 'utf8');
  // The address field's button is read by panel.js and sent as a claim.
  return [...html.matchAll(/data-rc-action="([^"]+)"/g)]
    .map((m) => m[1])
    .filter((action) => action !== 'peer-claim');
}

/** The samples of one classified call, valid and malformed. */
function samplesOf(call, classified) {
  if (classified.kind === 'literal') return { valid: [classified.key], malformed: [] };
  if (classified.kind === 'variable' && classified.key === 'action') {
    // sendAction(action) passes a data-rc-action.
    return { valid: buttonActions(), malformed: [] };
  }
  const table = classified.kind === 'variable' ? VARIABLE_SAMPLES : TEMPLATE_SAMPLES;
  const samples = table[classified.key];
  assert.ok(samples, `${call.name}: no sample for sendAction(${call.argument})`);
  return samples;
}

/** Every action the panel can send, and the malformed ones, read from its scripts. */
function panelActions() {
  const { calls, occurrences } = sendActionCalls();
  const valid = new Set();
  const malformed = new Set();
  let classifiedCount = 0;
  for (const call of calls) {
    const classified = classify(call.argument);
    assert.ok(classified, `${call.name}: sendAction(${call.argument}) is not one the test reads`);
    classifiedCount += 1;
    const samples = samplesOf(call, classified);
    for (const one of samples.valid) valid.add(one);
    for (const one of samples.malformed) malformed.add(one);
  }
  assert.equal(classifiedCount, occurrences, 'every sendAction( call must be classified');
  return { valid: [...valid], malformed: [...malformed], occurrences };
}

/** The envelope the shell wraps every action in. */
function envelopeOf(action) {
  return decodePanelEnvelope(
    JSON.stringify({ action, tab: 'network', access: 'stage', address: '' }),
  );
}

/** Whether the module that runs an action reads it. */
function secondStageAccepts(action) {
  if (action.startsWith('peer-')) return parsePeerAction(action) !== null;
  if (isSetlistAction(action)) return true;
  if (action.startsWith('set-language:') || action.startsWith('set-follow-mode:')) return true;
  return PANEL_OWN_ACTIONS.has(action);
}

test('the reader of the test reads every form a call can take', () => {
  assert.deepEqual(classify("'start'"), { kind: 'literal', key: 'start' });
  assert.deepEqual(classify('"start"'), { kind: 'literal', key: 'start' });
  assert.deepEqual(classify('`peer-ack:${key}`'), { kind: 'template', key: 'peer-ack:*' });
  assert.deepEqual(classify("'peer-ack:' + key"), { kind: 'template', key: 'peer-ack:*' });
  assert.deepEqual(classify('unpairAction'), { kind: 'variable', key: 'unpairAction' });
  assert.equal(classify('pick() ? a : b'), null);
  const source = "x.sendAction('rename-profile', { profileId: p.id, name: f(a, b) })";
  assert.equal(firstArgument(source, source.indexOf('(')), "'rename-profile'");
  const nested = 'sendAction(`peer-claim:${one.host}:${port(a, b)}`)';
  assert.equal(
    firstArgument(nested, nested.indexOf('(')),
    '`peer-claim:${one.host}:${port(a, b)}`',
  );
});

test('every action the panel can send passes both stages of the extension', () => {
  const { valid, occurrences } = panelActions();
  assert.ok(occurrences >= 15, `only ${occurrences} calls were read`);
  assert.ok(valid.length >= 20, `only ${valid.length} actions were read`);
  for (const must of ['peer-claim:192.168.1.50', 'peer-role:slave', 'start', 'close']) {
    assert.ok(valid.includes(must), `${must} must be among the actions read`);
  }
  for (const action of valid) {
    assert.equal(isKnownAction(action), true, `${action} must be a known action`);
    assert.equal(envelopeOf(action)?.action, action, `${action} must decode`);
    assert.equal(secondStageAccepts(action), true, `${action} must be read by its module`);
  }
  assert.ok(!valid.some((one) => one === 'peer-code' || one.startsWith('peer-pair')));
});

test('every malformed action is refused, and the operator hears of it', async () => {
  const { malformed } = panelActions();
  assert.ok(malformed.length >= Object.keys(TEMPLATE_SAMPLES).length);
  for (const action of malformed) {
    if (!envelopeOf(action)) continue; // Discarded: the panel shows notice.notUnderstood.
    assert.ok(
      action.startsWith('peer-'),
      `${action} passed the envelope with no module to refuse it`,
    );
    assert.equal(secondStageAccepts(action), false, `${action} must be refused by its module`);
    const outcome = await runPeerAction(action, 'en');
    assert.equal(outcome.ok, false, action);
  }
  for (const action of ['peer-claim:bad host', 'peer-claim:192.168.1.50:70000']) {
    const outcome = await runPeerAction(action, 'en');
    assert.match(outcome.message ?? '', /slave address was not accepted/, action);
  }
});

/** The notice the panel opens with, as the extension injected it. */
function initialNotice(page) {
  const match = /window\.INITIAL_NOTICE = (.*?);\s*\n/.exec(page);
  assert.ok(match, 'the panel carries no notice');
  return JSON.parse(match[1]);
}

/** A Live that answers the panel with the given answers, and keeps what it showed. */
function fakeLive(answers) {
  // The bundle is CommonJS and reads the page next to itself; under the
  // test runner the page sits under the root of the repository.
  globalThis.__dirname ??= process.cwd();
  const shown = [];
  const ui = {
    showModalDialog: async (url) => {
      shown.push(decodeURIComponent(url));
      return answers.shift() ?? '{"action":"close"}';
    },
  };
  return { context: { ui }, shown };
}

test('the panel says so when it sent something the extension did not read', async () => {
  for (const action of ['peer-role:boss', 'peer-ack:bad key']) {
    const { context, shown } = fakeLive([JSON.stringify({ action }), '{"action":"close"}']);
    await showPanelDialog(context);
    assert.equal(shown.length, 2, action);
    assert.equal(initialNotice(shown[1])?.key, 'notice.notUnderstood', action);
  }
});

test('a typed slave address that is refused is shown in a dialog', async () => {
  const claim = JSON.stringify({ action: 'peer-claim:bad host' });
  const { context, shown } = fakeLive([claim, 'ok', '{"action":"close"}']);
  await showPanelDialog(context);
  assert.equal(shown.length, 3);
  assert.ok(shown[1].includes('That slave address was not accepted'), shown[1].slice(0, 200));
  assert.equal(initialNotice(shown[2]), null);
});
