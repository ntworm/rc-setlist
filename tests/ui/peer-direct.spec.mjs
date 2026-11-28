// Copyright (c) 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// The phone's second path: Stage Control opens one socket straight to each
// paired slave, repeats every command the master acknowledged, shows "Dual
// path" or "Single path only", and keeps Stop working when the master drops.

import { expect, test } from '@playwright/test';
import { WebSocketServer } from 'ws';

const COPY = {
  en: {
    dual: 'Dual path',
    single: 'Single path only',
    lost: 'Main computer unreachable — Play and Stop go straight to the slaves',
  },
  'pt-BR': {
    dual: 'Dois caminhos',
    single: 'Um caminho só',
    lost: 'Computador principal fora de alcance — Play e Stop vão direto aos slaves',
  },
};
const HOLD_PAST_GATE_MS = 700;

/** A slave that answers the direct handshake and confirms every command, unless `silent`. */
async function startFakeSlave({ silent = false } = {}) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve) => server.once('listening', resolve));
  const received = [];
  server.on('connection', (socket) => {
    socket.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      received.push(msg);
      if (msg.type === 'handshake') {
        socket.send(
          JSON.stringify({
            type: 'handshake_ack',
            stateVersion: 1,
            transportSeq: 0,
            linkProtocol: 2,
          }),
        );
      } else if (typeof msg.commandId === 'string' && !silent) {
        socket.send(
          JSON.stringify({ type: 'direct_ack', commandId: msg.commandId, result: 'confirmed' }),
        );
      }
    });
  });
  return {
    port: server.address().port,
    received,
    close: () =>
      new Promise((resolve) => {
        for (const client of server.clients) client.terminate();
        server.close(resolve);
      }),
  };
}

async function openStage(page, locale) {
  await page.addInitScript((loc) => localStorage.setItem('rc-setlist.locale', loc), locale);
  await page.goto('/setlist/');
  await expect(page.locator('#statusDot')).toHaveClass(/connected/);
}

async function emit(request, payload) {
  await request.post('/__test__/emit', { data: payload });
}

function directTargets(...slaves) {
  return {
    type: 'direct_targets',
    followingCount: slaves.length,
    targets: slaves.map((slave) => ({
      key: `127.0.0.1:${slave.port}`,
      host: '127.0.0.1',
      port: slave.port,
      directToken: 'dt',
    })),
  };
}

async function holdStop(page) {
  const stop = page.locator('#btnStop');
  const pointer = { button: 0, pointerId: 9, pointerType: 'touch', isPrimary: true };
  await stop.dispatchEvent('pointerdown', pointer);
  await page.waitForTimeout(HOLD_PAST_GATE_MS);
  await stop.dispatchEvent('pointerup', pointer);
}

for (const locale of ['en', 'pt-BR']) {
  test(`${locale}: direct path repeats acked commands and keeps Stop when the master drops`, async ({
    page,
    request,
  }) => {
    const copy = COPY[locale];
    const slave = await startFakeSlave();
    try {
      await openStage(page, locale);
      const badge = page.locator('#peerPathBadge');
      await expect(badge).toBeHidden();

      await emit(request, directTargets(slave));
      await expect(badge).toHaveText(copy.dual);
      expect(slave.received.some((m) => m.type === 'sync_confirm')).toBe(true);

      await emit(request, {
        type: 'command_ack',
        commandId: 'ui-play-1',
        transportSeq: 3,
        deadlineMs: 800,
        wireCommand: { type: 'play' },
      });
      await expect
        .poll(() => slave.received.find((m) => m.commandId === 'ui-play-1'))
        .toMatchObject({ type: 'play', ttlMs: 800, transportSeq: 3 });

      await request.post('/__test__/master-down', { data: { down: true } });
      await expect(badge).toHaveText(copy.single);
      await expect(page.locator('#statusText')).toHaveText(copy.lost);
      await expect(page.locator('#networkErrorOverlay')).not.toHaveClass(/visible/);
      await expect(page.locator('#btnStop')).toBeEnabled();

      await holdStop(page);
      await expect.poll(() => slave.received.filter((m) => m.type === 'stop').length).toBe(1);
      const stop = slave.received.find((m) => m.type === 'stop');
      expect(stop.commandId.startsWith('direct-')).toBe(true);
      expect('transportSeq' in stop).toBe(false);
    } finally {
      await request.post('/__test__/master-down', { data: { down: false } });
      await slave.close();
    }
  });
}

test('a read-only page never opens the direct path', async ({ page, request }) => {
  const slave = await startFakeSlave();
  try {
    await page.goto('/setlist/?scenario=read-only');
    await expect(page.locator('#statusDot')).toHaveClass(/connected/);
    await emit(request, directTargets(slave));
    await page.waitForTimeout(300);
    expect(slave.received.length).toBe(0);
    await expect(page.locator('#peerPathBadge')).toBeHidden();
  } finally {
    await slave.close();
  }
});

test('two slaves: a master-down Stop reaches the live one and the silent one alarms', async ({
  page,
  request,
}) => {
  const live = await startFakeSlave();
  const silent = await startFakeSlave({ silent: true });
  try {
    await openStage(page, 'en');
    await emit(request, directTargets(live, silent));
    await expect(page.locator('#peerPathBadge')).toHaveText(COPY.en.dual);
    await request.post('/__test__/master-down', { data: { down: true } });
    await expect(page.locator('#statusText')).toHaveText(COPY.en.lost);
    await holdStop(page);
    await expect.poll(() => live.received.filter((m) => m.type === 'stop').length).toBe(1);
    await expect.poll(() => silent.received.filter((m) => m.type === 'stop').length).toBe(1);
    await expect(page.locator('#peerCommandAlert')).toContainText('SLAVE STILL NOT STOPPED');
    // Losing the last direct slave too must not wipe the record of who never stopped.
    await live.close();
    await silent.close();
    await expect(page.locator('#peerPathBadge')).toHaveText(COPY.en.single);
    await page.waitForTimeout(300);
    await expect(page.locator('#peerCommandAlert')).toContainText('SLAVE STILL NOT STOPPED');
  } finally {
    await request.post('/__test__/master-down', { data: { down: false } });
    await live.close();
    await silent.close();
  }
});

test('Panel Lock on master loss keeps the overlay away and Stop returns on unlock', async ({
  page,
  request,
}) => {
  const slave = await startFakeSlave();
  try {
    await page.addInitScript(() => localStorage.setItem('bridge_locked', 'true'));
    await openStage(page, 'en');
    await emit(request, directTargets(slave));
    await expect(page.locator('#peerPathBadge')).toHaveText(COPY.en.dual);
    await request.post('/__test__/master-down', { data: { down: true } });
    await expect(page.locator('#statusText')).toHaveText(COPY.en.lost);
    await expect(page.locator('#networkErrorOverlay')).not.toHaveClass(/visible/);
    await expect(page.locator('#btnStop')).toBeDisabled();
    await page.locator('#btnLock').click();
    await expect(page.locator('#btnStop')).toBeEnabled();
    await holdStop(page);
    await expect.poll(() => slave.received.filter((m) => m.type === 'stop').length).toBe(1);
  } finally {
    await request.post('/__test__/master-down', { data: { down: false } });
    await slave.close();
  }
});

test('a following slave without a direct target shows Single path only', async ({
  page,
  request,
}) => {
  const slave = await startFakeSlave();
  try {
    await openStage(page, 'pt-BR');
    await emit(request, { ...directTargets(slave), followingCount: 2 });
    await expect.poll(() => slave.received.some((m) => m.type === 'sync_confirm')).toBe(true);
    await expect(page.locator('#peerPathBadge')).toHaveText(COPY['pt-BR'].single);
    // The select is disabled while Live plays, so the change goes in the way the
    // locale spec sends it.
    await page.evaluate(() => {
      const select = document.querySelector('#languageSelect');
      select.value = 'en';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(page.locator('#peerPathBadge')).toHaveText(COPY.en.single);
  } finally {
    await slave.close();
  }
});

test('a Stop alarm of a slave the master no longer lists goes when the master returns', async ({
  page,
  request,
}) => {
  const silent = await startFakeSlave({ silent: true });
  try {
    await openStage(page, 'en');
    await emit(request, directTargets(silent));
    await request.post('/__test__/master-down', { data: { down: true } });
    await holdStop(page);
    await expect(page.locator('#peerCommandAlert')).toContainText('SLAVE STILL NOT STOPPED');
    await silent.close();
    // The master is back and lists no slave: the alarm of the old one is stale.
    await request.post('/__test__/master-down', { data: { down: false } });
    await expect(page.locator('#statusDot')).toHaveClass(/connected/);
    await emit(request, directTargets());
    await request.post('/__test__/master-down', { data: { down: true } });
    await expect(page.locator('#peerCommandAlert')).not.toContainText('SLAVE STILL NOT STOPPED');
  } finally {
    await request.post('/__test__/master-down', { data: { down: false } });
    await silent.close();
  }
});
