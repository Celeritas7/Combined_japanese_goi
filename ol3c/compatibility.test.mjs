import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { createLegacyAccess } from './technical-client.mjs';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const japanese = html.includes('class JLPTStudyApp');
const wordTable = japanese ? 'japanese_vocabulary' : 'vocabulary';
const markingTable = japanese ? 'japanese_user_markings' : 'user_markings';
const A = '10000000-0000-4000-8000-000000000001';
const B = '10000000-0000-4000-8000-000000000002';
const user = id => ({ id, email_confirmed_at: '2026-01-01', is_anonymous: false });
class MemoryStorage {
  values = new Map();
  get length() { return this.values.size; }
  key(i) { return [...this.values.keys()][i] ?? null; }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
}
function fixture(storage = new MemoryStorage()) {
  let current = { user: user(A), access_token: 'fixture-token-a' }, verified = user(A), reply;
  const listeners = [], calls = [], verifies = [];
  const auth = {
    getSession: async () => ({ data: { session: current } }),
    getUser: async token => { verifies.push(token); return { data: { user: verified } }; },
    onAuthStateChange: callback => { listeners.push(callback); return { data: { subscription: { unsubscribe() {} } } }; },
    signOut: async () => ({ error: null })
  };
  const context = vm.createContext({ console, URLSearchParams, setTimeout, crypto: webcrypto,
    document: { getElementById: () => null }, localStorage: storage });
  context.window = context;
  context.supabase = { createClient: () => ({ auth }) };
  context.createLegacyAccess = options => createLegacyAccess({ ...options, storage,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (reply) return reply(url, init);
      const table = new URL(url).pathname.split('/').at(-1);
      const rows = init.method === 'POST' ? [JSON.parse(init.body)] : init.method === 'DELETE' ? [] :
        table === wordTable ? [{ id: 1, kanji: '試', hiragana: 'し', page_no: 12 }] :
        table === markingTable ? [{ kanji: '試', marking: 2 }] : [];
      return new Response(JSON.stringify(rows));
    } });
  const source = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)][0][1]
    .replace(/import \{ createLegacyAccess \} from '[^']+';/, '')
    .replace(/window\.app = new (\w+)\(\);/, 'window.AppClass = $1;');
  vm.runInContext(source, context);
  const originalInit = context.AppClass.prototype.init;
  context.AppClass.prototype.init = () => {};
  const app = new context.AppClass(); context.app = app;
  context.AppClass.prototype.init = originalInit;
  app.accessEpoch = 0; app.technicalPaused = false; app.accessMessage = ''; app.retainedWork = [];
  app.render = () => {};
  return { app, calls, verifies, storage, context,
    pending: owner => vm.runInContext(`access.pending('${owner}')`, context),
    set verified(value) { verified = value; },
    set session(value) { current = value; },
    reply(value) { reply = value; },
    change(id) {
      current = id ? { user: user(id), access_token: id === A ? 'fixture-token-a' : 'fixture-token-b' } : null;
      verified = id ? user(id) : null;
      for (const callback of listeners) callback(id ? 'SIGNED_IN' : 'SIGNED_OUT', current);
    }
  };
}

test('actual page load keeps all reads under one verified identity and preserves source shapes', async () => {
  const f = fixture(); await f.app.loadAllData();
  assert.equal(f.verifies.length, 1); assert.equal(f.calls.length, japanese ? 5 : 2);
  assert.equal(f.app.user.id, A); assert.equal(f.app.markings['試'], 2);
  assert.equal((f.app.vocabulary || f.app.data)[0].week, 1);
  for (const call of f.calls) assert.equal(call.init.headers.Authorization, 'Bearer fixture-token-a');
});

test('signed-out and failed live verification make no data requests', async () => {
  const f = fixture(); f.session = null; await f.app.loadAllData();
  assert.equal(f.calls.length, 0); assert.equal(f.app.user, null);
  const g = fixture(); g.verified = user(B); await g.app.loadAllData();
  assert.equal(g.calls.length, 0); assert.equal(g.app.user, null);
});

test('a switch during a page read prevents followups and cannot publish old data', async () => {
  const f = fixture();
  f.reply(async () => { f.change(B); return new Response('[{"id":1,"kanji":"old"}]'); });
  await f.app.loadAllData();
  assert.equal(f.calls.length, 1); assert.equal(f.app.user, null);
  assert.equal((f.app.vocabulary || f.app.data).length, 0);
});

test('a silent switch cannot rebind an existing page or its work to the next account', async () => {
  const f = fixture(); await f.app.loadAllData();
  f.session = { user: user(B), access_token: 'fixture-token-b' }; f.verified = user(B);
  const before = f.calls.length; await f.app.loadAllData();
  assert.equal(f.app.user, null); assert.equal(f.calls.length, before);
});

test('a denied read without an Auth event clears prior private presentation', async () => {
  const f = fixture(); await f.app.loadAllData();
  f.reply(async () => new Response(null, { status: 403 }));
  await f.app.loadAllData();
  assert.equal(f.app.user, null); assert.equal((f.app.vocabulary || f.app.data).length, 0);
});

test('actual marking save is confirmed only by the matching returned row', async () => {
  const f = fixture(); await f.app.loadAllData();
  await f.app.updateMarking('試', 4);
  assert.equal(f.app.markings['試'], 4); assert.equal(f.pending(A).length, 0);
  const write = f.calls.at(-1);
  assert.equal(write.init.method, 'POST'); assert.equal(JSON.parse(write.init.body).user_id, A);
  assert.match(write.init.headers.Prefer, /return=representation/);
});

test('uncertain writes retain immutable original intents and are not blindly replayed', async () => {
  const f = fixture(); await f.app.loadAllData(); const before = f.calls.length;
  f.reply(async () => { throw Error('lost acknowledgement'); });
  await f.app.updateMarking('試', 4);
  const first = f.pending(A)[0];
  await f.app.updateMarking('試', 3);
  assert.equal(f.calls.length - before, 1); assert.equal(f.pending(A).length, 2);
  assert.equal(f.pending(A)[0].id, first.id);
  assert.equal(f.pending(A)[0].operation.body.marking, 4);
  assert.equal(f.app.markings['試'], 2);
});

test('switch during a write retains the original owner intent without restoring a stale marking', async () => {
  const f = fixture(); await f.app.loadAllData();
  f.reply(async (_url, init) => { f.change(B); return new Response(`[${init.body}]`); });
  await f.app.updateMarking('試', 5);
  assert.equal(f.app.user, null); assert.equal(Object.keys(f.app.markings).length, 0);
  assert.equal(f.pending(A).length, 1); assert.equal(f.pending(B).length, 0);
});

test('storage failure blocks dispatch while preserving the edit in memory', async () => {
  const storage = new MemoryStorage(), f = fixture(storage); await f.app.loadAllData();
  const before = f.calls.length; storage.setItem = () => { throw Error('quota'); };
  await f.app.updateMarking('試', 4);
  assert.equal(f.calls.length, before); assert.equal(f.pending(A).length, 1);
  assert.match(f.app.accessMessage, /Keep this tab open/);
});

test('two tabs retain distinct edits to the same target without replacing original evidence', async () => {
  const storage = new MemoryStorage(), first = fixture(storage), second = fixture(storage);
  await first.app.loadAllData(); await second.app.loadAllData();
  first.reply(async () => { throw Error('lost acknowledgement'); });
  await first.app.updateMarking('試', 4);
  const before = second.calls.length;
  await second.app.updateMarking('試', 5);
  assert.equal(second.calls.length, before);
  const pending = second.pending(A);
  assert.equal(pending.length, 2); assert.notEqual(pending[0].id, pending[1].id);
  assert.deepEqual(pending.map(item => item.operation.body.marking).sort(), [4, 5]);
});

if (japanese) {
  test('sign-out retains canvas and results; only the original verified owner can restore them', async () => {
    const f = fixture(); await f.app.loadAllData();
    const ink = { fictional: true }, answers = [{ correct: false }];
    f.app.canvasImageData = ink; f.app.srsAnswers = answers;
    f.change(null);
    assert.equal(f.app.canvasImageData, null); assert.equal(f.app.retainedWork[0].state.canvasImageData, ink);
    f.change(B); await f.app.loadAllData(); await f.app.restoreHeldWork();
    assert.equal(f.app.canvasImageData, null);
    f.change(A); await f.app.loadAllData(); await f.app.restoreHeldWork();
    assert.equal(f.app.canvasImageData, ink); assert.equal(f.app.srsAnswers, answers);
  });

  test('a new story draft is not cleared by acknowledgement of the earlier draft', async () => {
    const f = fixture(); await f.app.loadAllData();
    f.app.storyAlertTarget = { kanji: '試', source: 'fixture' };
    f.app.storyAlertComment = 'first';
    f.reply(async (_url, init) => { f.app.storyAlertComment = 'newer edit'; return new Response(`[${init.body}]`); });
    await f.app.submitStoryAlert();
    assert.equal(f.app.storyAlertComment, 'newer edit'); assert.ok(f.app.storyAlertTarget);
    assert.equal(f.pending(A).length, 0);
  });

  test('uncertain SRS log retains original result and cannot dispatch a duplicate', async () => {
    const f = fixture(); await f.app.loadAllData(); const before = f.calls.length;
    f.reply(async () => { throw Error('lost acknowledgement'); });
    await f.app.saveSRSMistake({ kanji: '試' }, 'writing', null);
    await f.app.saveSRSMistake({ kanji: '試' }, 'writing', null);
    assert.equal(f.calls.length - before, 1); assert.equal(f.pending(A).length, 2);
    assert.equal(f.pending(A)[0].operation.table, 'japanese_daily_test_log');
  });
}

test('reachable source has no direct SDK data calls or bare-key fallback', () => {
  assert.doesNotMatch(html, /(?:supabase|sb)\s*\.\s*(?:from|rpc)\s*\(/);
  assert.match(html, /supabase-js@2\.120\.0/);
});
