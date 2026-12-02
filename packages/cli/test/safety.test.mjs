import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// macOS exposes its temporary directory through /var; use the physical fixture root.
const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'loom-safety-'));
process.env.AGENT_LOOM_HOME = path.join(tmp, 'hub');
const X = await import('../src/fsx.mjs');
const C = await import('../src/config.mjs');
const S = await import('../src/skills.mjs');
const L = await import('../src/link.mjs');
const { syncCodexAgentsBlock } = await import('../src/codex-agents.mjs');
const { installBridgeRuntime } = await import('../src/mcp.mjs');
const cli = fileURLToPath(new URL('../bin/agentloom.mjs', import.meta.url));
const cfg = C.defaultConfig();
cfg.targets.dsh.skillsDir = path.join(tmp, 'dsh', 'skills');
cfg.targets.codex.skillsDir = path.join(tmp, 'codex', 'skills');
cfg.memory = { sources: [], sqlite: { enabled: false }, dshAgents: path.join(tmp, 'dsh', 'AGENTS.md'), codexAgentsPath: path.join(tmp, 'codex', 'AGENTS.md') };
C.saveConfig(cfg);
const agents = cfg.memory.codexAgentsPath;
const put = (p, text) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { env: process.env, encoding: 'utf8' });

test('unchanged writes preserve mtime so harness file watchers stay quiet', () => {
  const p = path.join(tmp, 'stable'); put(p, 'same');
  fs.utimesSync(p, 1000, 1000);
  X.writeText(p, 'same');
  assert.equal(fs.statSync(p).mtimeMs, 1000000);
});

test('corrupt existing JSON is never treated as an empty store', () => {
  const p = path.join(tmp, 'broken.json'); put(p, '{broken');
  assert.throws(() => X.readJson(p, { servers: {} }), /JSON/);
  assert.equal(X.readJson(path.join(tmp, 'absent'), null), null);
});

test('sync leaves global instructions alone unless explicitly opted in', () => {
  put(agents, '# User instructions\nkeep me\n');
  const before = fs.readFileSync(agents);
  assert.equal(syncCodexAgentsBlock(cfg).action, 'skipped');
  assert.deepEqual(fs.readFileSync(agents), before);
});

test('malformed or duplicate instruction markers fail without changing the file', () => {
  for (const body of ['# Mine\n<!-- agentloom:shared:start -->\nuser text', '<!-- agentloom:shared:end -->\n<!-- agentloom:shared:start -->', '<!-- agentloom:shared:start --><!-- agentloom:shared:end --><!-- agentloom:shared:end -->']) {
    put(agents, body);
    assert.throws(() => syncCodexAgentsBlock({ ...cfg, memory: { ...cfg.memory, injectIntoCodexAgents: true } }), /marker|标记/);
    assert.equal(fs.readFileSync(agents, 'utf8'), body);
  }
});

test('explicit instruction updates preserve CRLF outside the block and retain each preimage', () => {
  const opted = { ...cfg, memory: { ...cfg.memory, injectIntoCodexAgents: true } };
  const original = '# Mine\r\n\r\nmanual tail\r\n'; put(agents, original);
  syncCodexAgentsBlock(opted);
  assert.ok(fs.readFileSync(agents, 'utf8').endsWith('manual tail\r\n'));
  const files = fs.readdirSync(path.dirname(agents));
  assert.ok(files.some(f => f.startsWith('AGENTS.md.bak-agentloom-') && fs.readFileSync(path.join(path.dirname(agents), f), 'utf8') === original));
});

test('render refuses local edits before overwriting a junction target', () => {
  S.scaffoldSkill({ name: 'demo', description: 'demo' }); S.renderAll(cfg);
  const p = path.join(C.BUILD_DIR, 'skills', 'dsh', 'demo', 'SKILL.md');
  put(p, 'my manual fix\n');
  assert.throws(() => S.renderAll(cfg), /conflict|改动|冲突/);
  assert.equal(fs.readFileSync(p, 'utf8'), 'my manual fix\n');
});

test('invalid metadata cannot escape the build directory', () => {
  const meta = path.join(C.SKILLS_SRC, 'bad', 'skill.json');
  put(meta, JSON.stringify({ name: '../../../outside', description: 'bad' }));
  put(path.join(path.dirname(meta), 'core', 'SKILL.md'), 'bad');
  assert.throws(() => S.listSkills(), /name|名称|非法/);
  fs.rmSync(path.dirname(meta), { recursive: true });
});

test('DSH writable=false suppresses all link mutations', () => {
  const disabled = { ...cfg, targets: { ...cfg.targets, dsh: { ...cfg.targets.dsh, writable: false } } };
  L.linkDshSkills(disabled, ['demo']);
  assert.equal(fs.existsSync(path.join(cfg.targets.dsh.skillsDir, 'demo')), false);
});

test('a formerly managed link retargeted by the user is preserved on sync and unlink', () => {
  L.linkDshSkills(cfg, ['demo']);
  const link = path.join(cfg.targets.dsh.skillsDir, 'demo');
  const other = path.join(tmp, 'other'); fs.mkdirSync(other);
  L.removeJunction(link); L.createJunction(link, other);
  L.linkDshSkills(cfg, ['demo']);
  assert.equal(fs.realpathSync(link), fs.realpathSync(other));
  L.unlinkDshSkills(cfg, ['demo']);
  assert.equal(fs.realpathSync(link), fs.realpathSync(other));
});

test('link names cannot traverse out of the DSH skills directory', () => {
  assert.throws(() => L.linkDshSkills(cfg, ['../escape']), /name|名称|非法/);
});

test('requireHub does not migrate or delete legacy data during a read', () => {
  const elsewhere = path.join(tmp, 'uninitialised');
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `const c=await import(${JSON.stringify(new URL('../src/config.mjs', import.meta.url).href)}); try {c.requireHub()} catch { }`], { env: { ...process.env, AGENT_LOOM_HOME: elsewhere }, encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.equal(fs.existsSync(elsewhere), false);
});

test('doctor does not create the DSH skills directory', () => {
  const result = run('doctor');
  assert.ok(result.stdout.includes('doctor'));
  // The retargeting test created the original directory, use an absent new location.
  const p = path.join(tmp, 'doctor-must-not-create');
  C.saveConfig({ ...cfg, targets: { ...cfg.targets, dsh: { skillsDir: p } } });
  run('doctor');
  assert.equal(fs.existsSync(p), false);
  C.saveConfig(cfg);
});

test('runtime includes a CLI independent of the disposable workspace', () => {
  installBridgeRuntime();
  const runtimeCli = path.join(C.HUB_ROOT, 'runtime', 'bin', 'agentloom.mjs');
  assert.ok(fs.existsSync(runtimeCli));
  const result = spawnSync(process.execPath, [runtimeCli, 'status'], { env: process.env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('a live writer lock refuses a second mutation before any store changes', () => {
  const lock = path.join(C.HUB_ROOT, '.write.lock');
  put(lock, JSON.stringify({ pid: process.pid, token: 'test-live-owner' }));
  const before = fs.readFileSync(C.CONFIG_PATH);
  const result = run('memory', 'add', '--title=must-not-write', '--body=blocked');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /lock|占用|写入/);
  assert.deepEqual(fs.readFileSync(C.CONFIG_PATH), before);
  assert.equal(fs.existsSync(path.join(C.MEMORY_DIR, 'shared.md')), false);
  fs.unlinkSync(lock);
});

test('invalid commands release their lock and a following command can succeed', () => {
  assert.notEqual(run('memory', 'add', '--title=missing-body').status, 0);
  assert.equal(fs.existsSync(path.join(C.HUB_ROOT, '.write.lock')), false);
  assert.equal(run('memory', 'add', '--title=valid', '--body=preserved').status, 0);
});

test('writeText refuses a junction parent instead of overwriting unrelated files', () => {
  const real = path.join(tmp, 'write-real'); fs.mkdirSync(real);
  const link = path.join(tmp, 'write-link'); L.createJunction(link, real);
  put(path.join(real, 'keep'), 'original');
  assert.throws(() => X.writeText(path.join(link, 'keep'), 'changed'), /链接/);
  assert.equal(fs.readFileSync(path.join(real, 'keep'), 'utf8'), 'original');
});

test('failed atomic replacement retains the original bytes and removes temporary files', () => {
  const p=path.join(tmp,'rename-failure');put(p,'original');
  const rename=fs.renameSync;
  fs.renameSync=(from,to)=>{if(to===p)throw Object.assign(new Error('file is busy'),{code:'EPERM'});return rename(from,to);};
  try {assert.throws(()=>X.writeText(p,'replacement'),/busy/);}finally{fs.renameSync=rename;}
  assert.equal(fs.readFileSync(p,'utf8'),'original');
  assert.equal(fs.readdirSync(tmp).some(f=>f.startsWith('.rename-failure.')),false);
});

test('a crashed writer can be recovered only after its process exits', () => {
  const {status}=spawnSync(process.execPath,['--input-type=module','-e',`const {withHubLock}=await import(${JSON.stringify(new URL('../src/lock.mjs',import.meta.url).href)});withHubLock('crash',()=>process.exit(7));`],{env:process.env});
  assert.equal(status,7);
  assert.equal(run('unlock').status,0);
  assert.equal(fs.existsSync(path.join(C.HUB_ROOT,'.write.lock')),false);
});

test('audit identifies changed files without recording memory bodies', () => {
  const secret='PRIVATE-BODY-DO-NOT-LOG-123';
  const result=run('memory','add','--title=audit-example',`--body=${secret}`);
  assert.equal(result.status,0,result.stderr);
  const log=fs.readFileSync(path.join(C.HUB_ROOT,'operations.jsonl'),'utf8');
  const entry=JSON.parse(log.trim().split('\n').at(-1));
  assert.equal(entry.status,'ok');
  assert.equal(entry.operation,'memory add');
  assert.ok(entry.files.some(f=>f.path.endsWith('shared.md')&&f.after?.length===64));
  assert.equal(log.includes(secret),false);
});
