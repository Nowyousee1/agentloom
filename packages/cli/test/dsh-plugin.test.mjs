import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'loom-dsh-plugin-'));
process.env.AGENT_LOOM_HOME=root;
fs.mkdirSync(path.join(root,'runtime','bin'),{recursive:true});
fs.writeFileSync(path.join(root,'hub.json'), JSON.stringify({cli:{path:path.join(root,'missing-workspace','cli.mjs')}}));
fs.writeFileSync(path.join(root,'runtime','bin','agentloom.mjs'), 'console.log("STABLE_RUNTIME_OK");');
const {apply}=await import('../../dsh-plugin/index.js');

test('DSH sync survives a missing authoring workspace by using the installed runtime',async()=>{
  const tools=new Map();let digest;
  apply({tools:{register:def=>{tools.set(def.name,def);return ()=>{};}},systemPrompt:{context:def=>{digest=def.text;}},on(){}},{});
  const before=fs.readFileSync(path.join(root,'hub.json'));
  assert.equal(digest(),'');
  assert.deepEqual(fs.readFileSync(path.join(root,'hub.json')),before,'prompt rendering must be read-only');
  const result=await tools.get('loom_sync').execute({});
  assert.equal(result.ok,true,result.output);
  assert.equal(result.output,'STABLE_RUNTIME_OK');
});
