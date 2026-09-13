// Review probes: assert the observed defects, not the desired fixed behavior.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const ts = require(path.join(root, 'ai-workspace-web/node_modules/typescript'));
const instances = new Map();
const api = {};
const storage = new Map();
function loadStore(name) {
  const source = fs.readFileSync(path.join(root, `ai-workspace-web/src/stores/${name}.ts`), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(js, {
    exports,
    localStorage: { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k) },
    require: name => name === 'vue' ? { ref: value => ({value}), computed: fn => ({get value() {return fn();}}) }
      : name === 'pinia' ? { defineStore: (id, setup) => () => { if (!instances.has(id)) instances.set(id, setup()); return instances.get(id); } }
      : api,
  });
  return Object.values(exports)[0]();
}
function deferred() { let resolve; const promise = new Promise(r => resolve = r); return {promise, resolve}; }
(async () => {
  for (const [name, method] of [['chat','listMessages'], ['rag','listRagMessages']]) {
    const a = deferred(), b = deferred();
    api[method] = id => id === 1 ? a.promise : b.promise;
    const store = loadStore(name);
    const first = store.selectSession({id:1}), second = store.selectSession({id:2});
    b.resolve([{content:'B'}]); await second;
    a.resolve([{content:'A'}]); await first;
    assert.equal(store.currentSession.value.id, 2);
    assert.equal(store.messages.value[0].content, 'A');
    console.log(`REPRO ${name}: selected session B displays session A messages`);
  }
  const rag = loadStore('rag');
  const a = deferred(), b = deferred();
  api.listRagSessions = id => id === 1 ? a.promise : b.promise;
  const first = rag.selectKb(1), second = rag.selectKb(2);
  b.resolve([{id:20,kbId:2}]); await second;
  a.resolve([{id:10,kbId:1}]); await first;
  assert.equal(rag.selectedKbId.value, 2);
  assert.equal(rag.sessions.value[0].kbId, 1);
  console.log('REPRO rag: selected KB 2 displays KB 1 sessions');
  const auth = loadStore('auth');
  auth.setToken('review-placeholder'); auth.logout();
  const chat = loadStore('chat');
  assert.equal(chat.currentSession.value.id, 2);
  assert.equal(chat.messages.value[0].content, 'A');
  console.log('REPRO logout: previous user conversation remains in Pinia store');
})().catch(error => { console.error(error); process.exitCode = 1; });
