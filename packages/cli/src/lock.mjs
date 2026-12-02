import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { HUB_ROOT } from './config.mjs';
import * as X from './fsx.mjs';

export const LOCK_PATH = path.join(HUB_ROOT, '.write.lock');
let held = false;

export function withHubLock(operation, fn) {
  if (held) return fn();
  X.assertNoLinks(LOCK_PATH);
  X.ensureDir(HUB_ROOT);
  const token = randomUUID();
  const files = [];
  let status = 'error';
  let fd;
  try { fd = fs.openSync(LOCK_PATH, 'wx', 0o600); }
  catch (err) {
    if (err.code === 'EEXIST') throw new Error(`共享层写入被 lock 占用: ${LOCK_PATH}；等待当前操作完成；异常退出后运行 agentloom unlock。`);
    throw err;
  }
  try {
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token, operation, at: new Date().toISOString() }));
    fs.fsyncSync(fd);
    held = true;
    X.observeWrites(entry => files.push(entry));
    const result = fn();
    status = 'ok';
    return result;
  } finally {
    X.observeWrites(undefined);
    held = false;
    try {
      const audit = path.join(HUB_ROOT, 'operations.jsonl');
      X.assertNoLinks(audit);
      fs.appendFileSync(audit, JSON.stringify({ at: new Date().toISOString(), pid: process.pid, operation, status, files }) + '\n', { mode: 0o600 });
    } catch (err) { console.error(`[agentloom] audit 写入失败: ${err.code ?? 'error'}`); }
    fs.closeSync(fd);
    const owner = X.readJson(LOCK_PATH, null);
    if (owner?.token === token) fs.unlinkSync(LOCK_PATH);
  }
}

export function recoverLock() {
  X.assertNoLinks(LOCK_PATH);
  const owner = X.readJson(LOCK_PATH, null);
  if (!owner) return { action: 'absent' };
  if (!Number.isInteger(owner.pid) || owner.pid < 1) throw new Error('lock 内容无效，请保留现场检查。');
  try { process.kill(owner.pid, 0); }
  catch (err) {
    if (err.code !== 'ESRCH') throw err;
    fs.unlinkSync(LOCK_PATH);
    return { action: 'recovered', pid: owner.pid };
  }
  throw new Error(`lock 所属进程 ${owner.pid} 仍在运行，拒绝解锁。`);
}
