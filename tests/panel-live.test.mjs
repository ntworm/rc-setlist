import { test } from 'node:test';
import assert from 'node:assert';
import * as http from 'node:http';
import {
  injectLiveGlobal,
  openPanelModal,
  panelModalUrl,
  startPanelLive,
  tryStartPanelLive,
} from '../src/ui/panel-live.ts';

const PAGE = '<!DOCTYPE html><html><head></head><body><p>panel</p></body></html>';

const STATUS = () => ({
  peer: { paired: false, peers: [] },
  osc: { state: 'responding' },
  running: true,
  serverNow: 1234,
});

function request(port, { path, method = 'GET', host = `127.0.0.1:${port}` }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path, method, headers: { host }, agent: false },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

async function withListener(fn) {
  const live = await startPanelLive(PAGE, STATUS);
  try {
    await fn(live);
  } finally {
    await live.stop();
  }
}

test('the listener binds only 127.0.0.1 on an ephemeral port', async () => {
  await withListener(async (live) => {
    assert.strictEqual(live.address, '127.0.0.1');
    assert.ok(live.port > 0);
    assert.notStrictEqual(live.port, 4444);
    assert.match(live.nonce, /^[0-9a-f]{32}$/);
    assert.strictEqual(live.url, `http://127.0.0.1:${live.port}/panel/${live.nonce}`);
    assert.strictEqual(live.statusPath, `/panel/${live.nonce}/status`);
  });
});

test('the page and the status answer with the right nonce', async () => {
  await withListener(async (live) => {
    const page = await request(live.port, { path: `/panel/${live.nonce}` });
    assert.strictEqual(page.status, 200);
    assert.match(page.headers['content-type'], /text\/html/);
    assert.ok(page.body.includes('<p>panel</p>'));
    assert.ok(page.body.includes(`"statusPath":"/panel/${live.nonce}/status"`));
    assert.ok(page.body.includes('"intervalMs":2000'));
    for (const res of [page, await request(live.port, { path: live.statusPath })]) {
      assert.strictEqual(res.headers['cache-control'], 'no-store');
      assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');
      assert.ok(!Object.keys(res.headers).some((name) => name.startsWith('access-control-')));
    }
    const status = await request(live.port, { path: live.statusPath });
    assert.strictEqual(status.status, 200);
    const json = JSON.parse(status.body);
    assert.deepStrictEqual(Object.keys(json).sort(), ['osc', 'peer', 'running', 'serverNow']);
    assert.strictEqual(json.osc.state, 'responding');
  });
});

test('a wrong nonce or another path is 404', async () => {
  await withListener(async (live) => {
    const wrong = 'f'.repeat(32);
    assert.strictEqual((await request(live.port, { path: `/panel/${wrong}` })).status, 404);
    assert.strictEqual((await request(live.port, { path: `/panel/${wrong}/status` })).status, 404);
    assert.strictEqual((await request(live.port, { path: '/' })).status, 404);
    assert.strictEqual(
      (await request(live.port, { path: `/panel/${live.nonce}/other` })).status,
      404,
    );
  });
});

test('a method other than GET is 405', async () => {
  await withListener(async (live) => {
    const res = await request(live.port, { path: live.statusPath, method: 'POST' });
    assert.strictEqual(res.status, 405);
  });
});

test('another Host header is 403', async () => {
  await withListener(async (live) => {
    for (const host of ['evil.example:80', `localhost:${live.port}`, '127.0.0.1']) {
      const res = await request(live.port, { path: `/panel/${live.nonce}`, host });
      assert.strictEqual(res.status, 403, host);
    }
  });
});

test('after stop, connections are refused', async () => {
  const live = await startPanelLive(PAGE, STATUS);
  // A keep-alive socket held open must not keep the listener alive.
  const held = http.request({ host: '127.0.0.1', port: live.port, path: live.statusPath });
  held.on('error', () => {});
  held.flushHeaders();
  await new Promise((resolve) => setTimeout(resolve, 50));
  await live.stop();
  await assert.rejects(request(live.port, { path: live.statusPath }), /ECONNREFUSED/);
});

test('two openings get different nonces and ports', async () => {
  const one = await startPanelLive(PAGE, STATUS);
  const two = await startPanelLive(PAGE, STATUS);
  try {
    assert.notStrictEqual(one.nonce, two.nonce);
    assert.notStrictEqual(one.port, two.port);
    assert.strictEqual((await request(two.port, { path: one.statusPath })).status, 404);
  } finally {
    await one.stop();
    await two.stop();
  }
});

test('a start failure falls back to the data: page', async () => {
  const failing = async () => {
    throw new Error('EADDRINUSE');
  };
  const live = await tryStartPanelLive(PAGE, STATUS, failing);
  assert.strictEqual(live, null);
  const url = panelModalUrl(live, PAGE);
  assert.ok(url.startsWith('data:text/html,'));
  assert.ok(!decodeURIComponent(url).includes('RC_PANEL_LIVE'));
});

test('the modal opens the live URL while there is a status, and stops it after', async () => {
  let opened = '';
  const ui = {
    showModalDialog: async (url) => {
      opened = url;
      const res = await request(Number(url.split(':')[2].split('/')[0]), {
        path: url.slice(url.indexOf('/panel/')),
      });
      assert.strictEqual(res.status, 200);
      return 'answer';
    },
  };
  assert.strictEqual(await openPanelModal(ui, PAGE, STATUS), 'answer');
  assert.match(opened, /^http:\/\/127\.0\.0\.1:\d+\/panel\/[0-9a-f]{32}$/);
  const port = Number(opened.split(':')[2].split('/')[0]);
  await assert.rejects(request(port, { path: '/' }), /ECONNREFUSED/);
});

test('the modal stops the listener when it throws, and opens data: without a status', async () => {
  let opened = '';
  const throwing = {
    showModalDialog: async (url) => {
      opened = url;
      throw new Error('modal failed');
    },
  };
  await assert.rejects(openPanelModal(throwing, PAGE, STATUS), /modal failed/);
  const port = Number(opened.split(':')[2].split('/')[0]);
  await assert.rejects(request(port, { path: '/' }), /ECONNREFUSED/);

  const snapshot = { showModalDialog: async (url) => url };
  const url = await openPanelModal(snapshot, PAGE, null);
  assert.strictEqual(url, `data:text/html,${encodeURIComponent(PAGE)}`);
});

test('the live global goes right after <body>', () => {
  const out = injectLiveGlobal(PAGE, '/panel/abc/status');
  assert.ok(
    out.includes(
      '<body><script>window.RC_PANEL_LIVE = {"statusPath":"/panel/abc/status","intervalMs":2000};</script><p>',
    ),
  );
});
