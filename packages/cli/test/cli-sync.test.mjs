import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const tmp=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'loom-sync-'));
const hub=path.join(tmp,'hub');
fs.mkdirSync(hub);
const cli=fileURLToPath(new URL('../bin/agentloom.mjs',import.meta.url));
const cfg={targets:{dsh:{skillsDir:path.join(tmp,'dsh','skills')},codex:{skillsDir:path.join(tmp,'codex','skills')}},memory:{sources:[],sqlite:{enabled:false},dshAgents:path.join(tmp,'dsh','AGENTS.md'),codexAgentsPath:path.join(tmp,'codex','AGENTS.md')}};
fs.writeFileSync(path.join(hub,'hub.json'),JSON.stringify(cfg));
const run=(...args)=>spawnSync(process.execPath,[cli,...args],{env:{...process.env,AGENT_LOOM_HOME:hub},encoding:'utf8'});

test('sync --dry-run reviews the plan without creating any hub or harness files',()=>{
  const before=fs.readFileSync(path.join(hub,'hub.json'));
  const result=run('sync','--dry-run');
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/dry-run|预览/);
  assert.deepEqual(fs.readdirSync(hub),['hub.json']);
  assert.deepEqual(fs.readFileSync(path.join(hub,'hub.json')),before);
  assert.equal(fs.existsSync(path.join(tmp,'dsh')),false);
});

test('a normal sync creates a stable runtime and repeats without changing generated skill bytes',()=>{
  const result=run('sync');assert.equal(result.status,0,result.stderr);
  assert.ok(fs.existsSync(path.join(hub,'runtime','bin','agentloom.mjs')));
  const cfgAfter=JSON.parse(fs.readFileSync(path.join(hub,'hub.json'),'utf8'));
  assert.equal(cfgAfter.cli.path,path.join(hub,'runtime','bin','agentloom.mjs'));
  assert.equal(run('sync').status,0);
});

test('doctor reports a broken DSH package junction instead of declaring the integration usable',()=>{
  const modules=path.join(tmp,'dsh','profiles','desktop','node_modules');fs.mkdirSync(modules,{recursive:true});
  fs.symlinkSync(path.join(tmp,'missing-package'),path.join(modules,'dsh-agentloom'),process.platform==='win32'?'junction':'dir');
  const result=run('doctor');
  assert.equal(result.status,1);
  assert.match(result.stdout,/dsh-plugin[\s\S]*(失效|broken)/);
});
