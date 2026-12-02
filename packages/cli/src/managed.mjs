import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import * as X from './fsx.mjs';

const MANIFEST = '.agentloom-managed.json';
const hash = data => createHash('sha256').update(data).digest('hex');

export function collectFiles(root, prefix = '', out = {}) {
  if (!X.exists(root)) return out;
  X.assertNoLinks(root);
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    const file = path.join(root, e.name);
    if (e.isSymbolicLink()) throw new Error(`拒绝链接资源: ${file}`);
    if (e.isDirectory()) collectFiles(file, rel, out);
    else if (e.isFile() && e.name !== MANIFEST) out[rel] = fs.readFileSync(file);
  }
  return out;
}

// Preflight every destination before the first write. Only known, unchanged generated files
// can be replaced/deleted. First adoption requires byte-identical existing files.
export function publishTrees(plans, opts = {}) {
  const jobs = plans.map(({ root, files }) => {
    X.assertNoLinks(root);
    const old = X.readJson(path.join(root, MANIFEST), null);
    const actual = collectFiles(root);
    for (const [rel, data] of Object.entries(actual)) {
      const expected = old?.files?.[rel];
      if (expected ? expected !== hash(data) : !files[rel] || !data.equals(Buffer.from(files[rel]))) {
        throw new Error(`生成文件冲突，保留本地改动，请先将改动合回真源: ${path.join(root, rel)}`);
      }
    }
    for (const rel of Object.keys(old?.files ?? {})) {
      if (!actual[rel]) throw new Error(`生成文件冲突，文件被删除，拒绝静默恢复: ${path.join(root, rel)}`);
    }
    for (const rel of Object.keys(files)) {
      if (path.isAbsolute(rel) || rel.split(/[\\/]/).some(s => s === '..' || s === '.')) throw new Error(`非法产物路径: ${rel}`);
    }
    return { root, files, actual };
  });
  if (opts.dryRun) return jobs;
  for (const { root, files, actual } of jobs) {
    for (const [rel, data] of Object.entries(files)) {
      const p = path.join(root, rel);
      X.writeText(p, Buffer.from(data));
    }
    for (const rel of Object.keys(actual)) if (!Object.hasOwn(files, rel)) {
      const p = path.join(root, rel);
      fs.unlinkSync(p); X.noteWrite(p, actual[rel], null, 'delete-generated');
    }
    X.writeJson(path.join(root, MANIFEST), { version: 1, files: Object.fromEntries(Object.entries(files).map(([rel, data]) => [rel, hash(data)])) });
  }
}
