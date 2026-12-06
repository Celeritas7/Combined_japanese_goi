import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { createLegacyAccess } from './technical-client.mjs';
import { LEGACY_GOI_ROUTES, PROPOSED_PREFIXED_GOI_ROUTES, goiResources } from './goi-routes.mjs';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const japanese = html.includes('class JLPTStudyApp');
const wordTable = japanese ? 'japanese_vocabulary' : 'vocabulary';
const markingTable = japanese ? 'japanese_user_markings' : 'user_markings';
const A = '10000000-0000-4000-8000-000000000001';
const B = '10000000-0000-4000-8000-000000000002';
const user = id => ({ id, email_confirmed_at: '2026-01-01', is_anonymous: false });
const counted = (rows,total=rows.length) => new Response(JSON.stringify(rows), {
  headers:{'content-range':rows.length?`0-${rows.length-1}/${total}`:`*/${total}`}
});
class MemoryStorage {
  values = new Map();
  get length() { return this.values.size; }
  key(i) { return [...this.values.keys()][i] ?? null; }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
}
function fixture(storage = new MemoryStorage(), profile = LEGACY_GOI_ROUTES) {
  let current = { user: user(A), access_token: 'fixture-token-a' }, verified = user(A), reply;
  const listeners = [], calls = [], verifies = [];
  const auth = {
    getSession: async () => ({ data: { session: current } }),
    getUser: async token => { verifies.push(token); return { data: { user: verified } }; },
    onAuthStateChange: callback => { listeners.push(callback); return { data: { subscription: { unsubscribe() {} } } }; },
    signOut: async () => ({ error: null })
  };
  const context = vm.createContext({ console, URLSearchParams, setTimeout, structuredClone, crypto: webcrypto,
    document: { getElementById: () => null }, localStorage: storage, goiRoutes: profile, goiResources });
  context.window = context;
  context.supabase = { createClient: () => ({ auth }) };
  context.createLegacyAccess = options => createLegacyAccess({ ...options, storage,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (reply) return reply(url, init);
      const table = new URL(url).pathname.split('/').at(-1);
      const rows = init.method === 'POST' ? [JSON.parse(init.body)] : init.method === 'DELETE' ? [] :
        table === (japanese ? wordTable : profile.vocabulary) ? [{ id: 1, kanji: '試', hiragana: 'し', page_no: 12 }] :
        table === (japanese ? markingTable : profile.markings) ? [{ user_id: current.user.id, kanji: '試', marking: 2 }] : [];
      return counted(rows);
    } });
  const source = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)][0][1]
    .replace(/import \{ createLegacyAccess \} from '[^']+';/, '')
    .replace(/import \{ LEGACY_GOI_ROUTES as goiRoutes, goiResources \} from '[^']+';/, '')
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
  const f = fixture(); await f.app.loadAllData();
  f.reply(async () => { throw Error('lost acknowledgement'); });
  await f.app.updateMarking('試', 4);
  const first = f.pending(A)[0];
  assert.equal(f.app.user, null);
  f.reply(undefined); await f.app.loadAllData();
  await f.app.updateMarking('試', 3);
  assert.equal(f.calls.filter(call => call.init.method === 'POST').length, 1); assert.equal(f.pending(A).length, 2);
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
    assert.equal(f.app.canvasImageData, ink); assert.deepEqual(f.app.srsAnswers, answers);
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
    const f = fixture(); await f.app.loadAllData();
    f.reply(async () => { throw Error('lost acknowledgement'); });
    await f.app.saveSRSMistake({ kanji: '試' }, 'writing', null);
    f.reply(undefined); await f.app.loadAllData();
    await f.app.saveSRSMistake({ kanji: '試' }, 'writing', null);
    assert.equal(f.calls.filter(call => call.init.method === 'POST').length, 1); assert.equal(f.pending(A).length, 2);
    assert.equal(f.pending(A)[0].operation.table, 'japanese_daily_test_log');
  });
}

test('reachable source has no direct SDK data calls or bare-key fallback', () => {
  assert.doesNotMatch(html, /(?:supabase|sb)\s*\.\s*(?:from|rpc)\s*\(/);
  assert.match(html, /supabase-js@2\.120\.0/);
});

test('silent account switch during a write holds old private state even without an Auth event', async () => {
  const f = fixture(); await f.app.loadAllData();
  f.reply(async (_url, init) => {
    f.session = { user: user(B), access_token: 'fixture-token-b' }; f.verified = user(B);
    return new Response(`[${init.body}]`);
  });
  await f.app.updateMarking('試', 4);
  assert.equal(f.app.user, null); assert.equal((f.app.vocabulary || f.app.data).length, 0);
  assert.equal(f.pending(A).length, 1); assert.equal(f.pending(B).length, 0);
});

if (japanese) {
  test('repeated blank account boundaries cannot hide the earlier recoverable handwriting', async () => {
    const f = fixture(); await f.app.loadAllData();
    const ink = { originalInk: true }; f.app.canvasImageData = ink;
    f.change(null); f.change(A); await f.app.loadAllData();
    f.change(null); f.change(A); await f.app.loadAllData();
    await f.app.restoreHeldWork();
    assert.equal(f.app.canvasImageData, ink); assert.equal(f.app.retainedWork.length, 1);
  });

  test('retained SRS configuration is a snapshot and restores its original test semantics', async () => {
    const f = fixture(); await f.app.loadAllData();
    f.app.srsConfig.testType = 'writing'; f.app.srsConfig.markingCounts[1] = 7;
    f.app.srsView = 'test'; f.app.srsWords = [{ kanji: 'original' }]; f.app.selectedLevel = 'N2';
    f.change(B); await f.app.loadAllData();
    f.app.srsConfig.testType = 'kanji_to_hiragana'; f.app.srsConfig.markingCounts[1] = 0;
    f.change(A); await f.app.loadAllData(); await f.app.restoreHeldWork();
    assert.equal(f.app.srsConfig.testType, 'writing'); assert.equal(f.app.srsConfig.markingCounts[1], 7);
    assert.equal(f.app.selectedLevel, 'N2');
    f.app.srsWords.push({ kanji: 'new' });
    assert.equal(f.app.retainedWork.find(item => item.owner === A).state.srsWords.length, 1);
  });

  test('restoring an older sheet also retains the current same-owner handwriting', async () => {
    const f = fixture(); await f.app.loadAllData(); const older = { older: true }, newer = { newer: true };
    f.app.canvasImageData = older; f.change(null); f.change(A); await f.app.loadAllData();
    f.app.canvasImageData = newer; await f.app.restoreHeldWork();
    assert.equal(f.app.canvasImageData, older);
    assert.ok(f.app.retainedWork.some(item => item.owner === A && item.state.canvasImageData === newer));
  });

  test('a mismatched story-alert acknowledgement cannot settle or discard its original comment', async () => {
    const f = fixture(); await f.app.loadAllData();
    f.app.storyAlertTarget = { kanji: '試', source: 'fixture' }; f.app.storyAlertComment = 'original comment';
    f.reply(async (_url, init) => new Response(JSON.stringify([{ ...JSON.parse(init.body), comment: 'wrong', alert_type: 'other' }])));
    await f.app.submitStoryAlert();
    assert.equal(f.pending(A).length, 1); assert.equal(f.pending(A)[0].operation.body.comment, 'original comment');
    assert.equal(f.app.user, null);
    f.reply(undefined); await f.app.loadAllData(); await f.app.restoreHeldWork();
    assert.equal(f.app.storyAlertComment, 'original comment'); assert.ok(f.app.storyAlertTarget);
  });

  test('an SRS acknowledgement must match the original test kind, date and outcome', async () => {
    const f = fixture(); await f.app.loadAllData();
    f.reply(async (_url, init) => new Response(JSON.stringify([{ ...JSON.parse(init.body), test_type: 'other', is_correct: true }])));
    await f.app.saveSRSMistake({ kanji: '試' }, 'writing', null);
    assert.equal(f.pending(A).length, 1); assert.equal(f.pending(A)[0].operation.body.test_type, 'writing');
    assert.equal(f.pending(A)[0].operation.body.is_correct, false); assert.equal(f.app.user, null);
  });

  function canvasLifecycle(f) {
    let currentCanvas = null;
    const timers = [];
    function newCanvas() {
      const canvas = { pixels: null, parentElement: { getBoundingClientRect: () => ({ width: 120 }) }, addEventListener() {} };
      let width = 120, height = 180;
      Object.defineProperties(canvas, {
        width: { get: () => width, set: value => { width = value; canvas.pixels = null; } },
        height: { get: () => height, set: value => { height = value; canvas.pixels = null; } }
      });
      canvas.getContext = () => ({
        getImageData: () => canvas.pixels,
        putImageData: image => { canvas.pixels = image; }, clearRect: () => { canvas.pixels = null; }
      });
      return canvas;
    }
    const main = { set innerHTML(html) { currentCanvas = html.includes('writingCanvas') ? newCanvas() : null; } };
    f.context.document.getElementById = id => id === 'app' ? main : id === 'writingCanvas' ? currentCanvas : null;
    f.context.setTimeout = fn => { timers.push(fn); return timers.length; };
    for (const name of ['renderHeader', 'renderTabs', 'renderStoryOverlay', 'renderStoryAlertForm']) f.app[name] = () => '';
    f.app.renderLogin = () => '<p>Signed out</p>'; f.app.attachEventListeners = () => {};
    f.app.renderContent = () => f.app.studyView === 'flashcard' ? '<canvas id="writingCanvas"></canvas>' : '';
    f.app.render = f.context.AppClass.prototype.render;
    f.app.currentTab = 'study'; f.app.studyView = 'flashcard'; f.app.selectedTestType = 'writing';
    return { timers, canvas: () => currentCanvas, draw(image) { currentCanvas.pixels = image; } };
  }

  test('late marking success and local failure preserve newer ink through the actual render/canvas lifecycle', async () => {
    for (const outcome of ['success', 'local-failure']) {
      const f = fixture(); await f.app.loadAllData(); const ui = canvasLifecycle(f);
      f.app.render(); ui.timers.shift()();
      f.reply(async (_url, init) => new Response(`[${init.body}]`));
      if (outcome === 'local-failure') f.storage.setItem = () => { throw Error('quota'); };
      const saving = f.app.updateMarking('試', 4);
      const ink = { laterWord: outcome }; f.app.currentIndex = 1; ui.draw(ink);
      await saving;
      assert.equal(f.app.canvasImageData, ink);
      while (ui.timers.length) ui.timers.shift()();
      assert.equal(ui.canvas().pixels, ink);
    }
  });

  test('a queued old-account canvas initializer cannot clear the later account drawing', async () => {
    const f = fixture(); await f.app.loadAllData(); const ui = canvasLifecycle(f);
    f.app.render(); const oldCallback = ui.timers.shift();
    f.change(B); await f.app.loadAllData();
    f.app.currentTab = 'study'; f.app.studyView = 'flashcard'; f.app.selectedTestType = 'writing'; f.app.render();
    while (ui.timers.length) ui.timers.shift()();
    const ink = { laterAccount: true }; ui.draw(ink); oldCallback();
    assert.equal(ui.canvas().pixels, ink);
  });
}


// The alternate source is intentionally a fixture-only profile. The actual
// entrypoint keeps the original route until a separately approved mapping.
test('active entrypoint keeps only the original route profile; no alternate fallback', () => {
  assert.match(html, /import \{ LEGACY_GOI_ROUTES as goiRoutes, goiResources \}/);
  assert.doesNotMatch(html, /PROPOSED_PREFIXED_GOI_ROUTES/);
  assert.throws(() => goiResources({ vocabulary: 'vocabulary', markings: 'user_markings' }));
});

test('proposed prefixed route profile preserves the actual page load and exact marking contract', async () => {
  const f = fixture(new MemoryStorage(), PROPOSED_PREFIXED_GOI_ROUTES);
  await f.app.loadAllData();
  assert.equal(f.app.dataLoaded, true);
  assert.equal(f.app.data[0].week, 1);
  assert.equal(f.app.markings['試'], 2);
  await f.app.updateMarking('試', 4);
  assert.deepEqual(f.calls.map(c => new URL(c.url).pathname.split('/').at(-1)),
    ['japanese_vocabulary', 'japanese_user_markings', 'japanese_user_markings']);
  const write = f.calls.at(-1);
  assert.equal(new URL(write.url).searchParams.get('on_conflict'), 'user_id,kanji');
  const body = JSON.parse(write.init.body);
  assert.deepEqual(Object.keys(body).sort(), ['kanji', 'marking', 'updated_at', 'user_id']);
  assert.equal(body.user_id, A); assert.equal(body.kanji, '試'); assert.equal(body.marking, 4);
  assert.equal(f.app.markings['試'], 4);
  assert.equal(f.pending(A).length, 0);
});

test('missing original vocabulary or marking relation does not retry under another profile', async () => {
  for (const missing of [LEGACY_GOI_ROUTES.vocabulary, LEGACY_GOI_ROUTES.markings]) {
    const f = fixture();
    f.reply(async url => new URL(url).pathname.endsWith('/' + missing)
      ? new Response(null, { status: 404 })
      : counted([{ id: 1, kanji: '試', page_no: 12 }]));
    await f.app.loadAllData();
    assert.equal(f.app.user, null); assert.equal(f.app.dataLoaded, false);
    assert.equal(f.app.data.length, 0);
    assert.match(f.app.accessMessage, /source is unavailable/);
    assert.match(f.app.accessMessage, /No alternate collection was used/);
    assert.ok(f.calls.every(c => !new URL(c.url).pathname.includes('/japanese_')));
    const before = f.calls.length;
    await f.app.updateMarking('試', 4);
    assert.equal(f.calls.length, before);
  }
});

test('unresolved original-profile edits cannot be replayed by the proposed profile', async () => {
  const storage = new MemoryStorage();
  const first = fixture(storage); await first.app.loadAllData();
  first.reply(async () => { throw Error('lost acknowledgement'); });
  await first.app.updateMarking('試', 3);
  const original = first.pending(A)[0], key = 'ol3c-combined-goi-intent:' + A + ':' + original.id;
  const raw = storage.getItem(key);
  const alternate = fixture(storage, PROPOSED_PREFIXED_GOI_ROUTES); await alternate.app.loadAllData();
  const before = alternate.calls.length;
  await alternate.app.updateMarking('試', 4);
  assert.equal(alternate.calls.length, before);
  assert.equal(storage.getItem(key), raw);
  assert.equal(alternate.pending(A).length, 2);
  assert.equal(alternate.app.markings['試'], 2);
});

test('malformed original-owner intent or acknowledgement holds new writes without altering evidence', async () => {
  for (const mode of ['intent', 'ack']) {
    const storage = new MemoryStorage(), f = fixture(storage);
    await f.app.loadAllData();
    const id = 'fixture-prior';
    const key = 'ol3c-combined-goi-intent:' + A + ':' + id;
    const raw = mode === 'intent' ? '{incomplete' : JSON.stringify({
      version: 1, id, owner: A, operation: { target: 'marking:試', table: 'user_markings', method: 'POST' }
    });
    storage.setItem(key, raw);
    if (mode === 'ack') storage.setItem(key + ':ack', '{"id":"unrelated"}');
    const before = f.calls.length;
    await f.app.updateMarking('試', 4);
    assert.equal(f.calls.length, before);
    assert.equal(storage.getItem(key), raw);
    if (mode === 'ack') assert.equal(storage.getItem(key + ':ack'), '{"id":"unrelated"}');
    assert.ok(f.pending(A).some(item => item.operation.body?.marking === 4));
    assert.equal(f.app.markings['試'], 2);
  }
});

test('an unknown word or incomplete collection cannot dispatch a marking', async () => {
  const f = fixture(); await f.app.loadAllData();
  const before = f.calls.length;
  await f.app.updateMarking('未読', 4);
  f.app.dataLoaded = false;
  await f.app.updateMarking('試', 4);
  assert.equal(f.calls.length, before);
});

test('complete actual collection retains every marking, including unmatched and zero, below a server page cap', async () => {
  const f = fixture();
  const vocab = Array.from({length:4159}, (_,i)=>({id:i+1,kanji:'語'+i,page_no:12}));
  const marks = Array.from({length:3753}, (_,i)=>({user_id:A,kanji:i===3752?'未対応':'語'+i,marking:i%6}));
  f.reply(async (url,init)=>{
    const u=new URL(url),p=u.searchParams,table=u.pathname.split('/').at(-1);
    if (table===wordTable||table===markingTable) {
      const rows=table===wordTable?vocab:marks;
      const offset=Number(p.get('offset')),limit=Number(p.get('limit'));
      assert.equal(init.headers.Prefer,'count=exact');
      assert.equal(p.get('order'),table===wordTable?'id.asc':'kanji.asc');
      if(table===markingTable) {
        assert.equal(p.get('user_id'),'eq.'+A);
        assert.equal(p.get('select'),'user_id,kanji,marking');
      }
      return counted(rows.slice(offset,offset+Math.min(137,limit)),rows.length);
    }
    return new Response('[]');
  });
  await f.app.loadAllData();
  assert.equal(f.app.user?.id,A);
  assert.equal((f.app.vocabulary||f.app.data).length,4159);
  assert.equal(Object.keys(f.app.markings).length,3753);
  assert.equal(f.app.markings['未対応'],3752%6);
  assert.equal(f.app.markings['語0'],0);
  assert.equal(f.verifies.length,1);
  assert.ok(f.calls.filter(c=>new URL(c.url).pathname.endsWith('/'+markingTable)).length>7);
  assert.equal(f.calls.filter(c=>c.init.method==='POST').length,0);
});

test('missing counts, duplicate keys, count drift, invalid owner and premature end hold the whole marking load', async () => {
  for (const mode of ['count','duplicate','drift','owner','empty']) {
    const f=fixture();
    const original={user_id:A,kanji:'試',marking:2};
    f.reply(async (url)=>{
      const u=new URL(url),table=u.pathname.split('/').at(-1);
      if(table===wordTable)return counted([{id:1,kanji:'試',page_no:12}]);
      if(table!==markingTable)return new Response('[]');
      if(mode==='count')return new Response(JSON.stringify([original]));
      if(mode==='owner')return counted([{...original,user_id:B}]);
      const offset=Number(u.searchParams.get('offset'));
      if(offset===0)return counted([original],2);
      if(mode==='drift')return counted([{...original,kanji:'別'}],3);
      if(mode==='empty')return counted([],2);
      return counted([original],2);
    });
    await f.app.loadAllData();
    assert.equal(f.app.user,null,mode);
    assert.equal((f.app.vocabulary||f.app.data).length,0,mode);
    assert.deepEqual(Object.keys(f.app.markings),[],mode);
    const n=f.calls.length;
    await f.app.updateMarking('試',4);
    assert.equal(f.calls.length,n,mode);
  }
});

test('account change during a later marking page never publishes earlier private pages', async () => {
  const f=fixture();
  f.reply(async url=>{
    const u=new URL(url),table=u.pathname.split('/').at(-1);
    if(table===wordTable)return counted([{id:1,kanji:'試',page_no:12}]);
    if(table!==markingTable)return new Response('[]');
    if(u.searchParams.get('offset')==='0')return counted([{user_id:A,kanji:'試',marking:2}],2);
    f.change(B);
    return counted([{user_id:A,kanji:'別',marking:3}],2);
  });
  await f.app.loadAllData();
  assert.equal(f.app.user,null);
  assert.equal(Object.keys(f.app.markings).length,0);
  assert.equal((f.app.vocabulary||f.app.data).length,0);
  assert.equal(f.calls.filter(c=>c.init.method==='POST').length,0);
});

test('unsupported historical marking is preserved and held without losing the complete collection', async () => {
  for (const original of [null, -1, 6, 'legacy']) {
    const f=fixture();
    const vocab=[
      {id:1,kanji:'試',hiragana:'し',level:'N2',page_no:12},
      {id:2,kanji:'旧',hiragana:'きゅう',level:'N2',page_no:12},
      {id:3,kanji:'未',hiragana:'み',level:'N2',page_no:12}
    ];
    const marks=[{user_id:A,kanji:'試',marking:2},{user_id:A,kanji:'旧',marking:original},
      {user_id:A,kanji:'未',marking:0},{user_id:A,kanji:'別',marking:4}];
    f.reply(async (url,init)=>{
      const u=new URL(url),table=u.pathname.split('/').at(-1);
      if(init.method==='POST') return counted([JSON.parse(init.body)]);
      if(init.method==='DELETE') return counted([]);
      if(table===wordTable) return counted(vocab);
      if(table===markingTable) return counted(marks);
      return counted([]);
    });
    await f.app.loadAllData();
    assert.equal(f.app.user?.id,A);
    assert.equal((f.app.vocabulary||f.app.data).length,3);
    assert.equal(Object.keys(f.app.markings).length,4);
    assert.equal(f.app.markings['旧'],original);
    assert.equal(f.app.markings['未'],0);
    assert.equal(f.app.markings['別'],4);
    assert.equal(f.app.getMarking(vocab[1]),6);
    assert.equal(f.app.getMarking(vocab[2]),0);
    const stats=japanese?f.app.getStatsByLevel('ALL'):f.app.getStats();
    assert.equal(stats.byMark[6],1);
    assert.equal(stats.byMark[0],1);
    const before=f.calls.length;
    await f.app.updateMarking('旧',0);
    await f.app.updateMarking('旧',4);
    await f.app.updateMarking('試',6);
    assert.equal(f.calls.length,before);
    assert.equal(f.pending(A).length,0);
    assert.equal(f.app.markings['旧'],original);
    assert.match(f.app.accessMessage,/Legacy marking/);
    await f.app.updateMarking('試',3);
    assert.equal(f.app.markings['試'],3);
    assert.equal(f.app.markings['旧'],original);
    assert.equal(f.calls.filter(c=>c.init.method==='POST').length,1);
    assert.equal(f.calls.filter(c=>c.init.method==='DELETE').length,0);
    f.change(B);
    assert.deepEqual(Object.keys(f.app.markings),[]);
  }
});

test('malformed marking records still fail closed rather than becoming legacy holds',async()=>{
  for(const row of [{user_id:A,kanji:'試'}, {user_id:A,kanji:'試',marking:{}}, {user_id:B,kanji:'試',marking:6}]){
    const f=fixture();
    f.reply(async url=>{
      const table=new URL(url).pathname.split('/').at(-1);
      if(table===wordTable)return counted([{id:1,kanji:'試',level:'N2',page_no:12}]);
      if(table===markingTable)return counted([row]);
      return counted([]);
    });
    await f.app.loadAllData();
    assert.equal(f.app.user,null);
    assert.deepEqual(Object.keys(f.app.markings),[]);
    assert.equal((f.app.vocabulary||f.app.data).length,0);
  }
});
