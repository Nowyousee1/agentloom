import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

let writeObserver;
export function observeWrites(observer) { writeObserver = observer; }
export function noteWrite(p, before, after, action = 'write') {
  const digest = data => data === null ? null : createHash('sha256').update(data).digest('hex');
  writeObserver?.({ path: path.resolve(p), action, before: digest(before), after: digest(after) });
}

export function exists(p) {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
}

export function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

export function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

export function readText(p) {
  return fs.readFileSync(p, 'utf8');
}

export function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw new Error(`cannot read JSON ${p}: ${err.message}`);
  }
}

export function assertNoLinks(p) {
  let current = path.resolve(p);
  for (;;) {
    try {
      if (fs.lstatSync(current).isSymbolicLink()) throw new Error(`拒绝经链接写入: ${current}`);
    } catch (err) { if (err.code !== 'ENOENT') throw err; }
    const parent = path.dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

export function writeText(p, text, opts = {}) {
  assertNoLinks(p);
  const data = Buffer.from(text, 'utf8');
  const before = exists(p) ? fs.readFileSync(p) : null;
  if (opts.expected !== undefined && !before?.equals(Buffer.from(opts.expected))) {
    throw new Error(`写入冲突，文件已被其他程序修改: ${p}`);
  }
  if (before?.equals(data)) return p;
  ensureDir(path.dirname(p));
  const temp = path.join(path.dirname(p), `.${path.basename(p)}.${randomUUID()}.tmp`);
  let fd;
  try {
    fd = fs.openSync(temp, 'wx', exists(p) ? fs.statSync(p).mode : 0o600);
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    assertNoLinks(p);
    if (opts.expected !== undefined && !fs.readFileSync(p).equals(Buffer.from(opts.expected))) {
      throw new Error(`写入冲突，文件已被其他程序修改: ${p}`);
    }
    fs.renameSync(temp, p);
    noteWrite(p, before, data);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    if (exists(temp)) fs.unlinkSync(temp);
  }
  return p;
}

export function writeJson(p, value) {
  return writeText(p, JSON.stringify(value, null, 2) + '\n');
}

export function listDirs(p) {
  if (!exists(p)) return [];
  return fs
    .readdirSync(p, { withFileTypes: true })
    .filter((d) => d.isDirectory() || d.isSymbolicLink())
    .map((d) => d.name)
    .sort();
}

export function listFiles(p, filter = () => true) {
  if (!exists(p)) return [];
  return fs
    .readdirSync(p, { withFileTypes: true })
    .filter((d) => d.isFile() && filter(d.name))
    .map((d) => d.name)
    .sort();
}

export function copyDir(src, dst) {
  if (!exists(src)) return;
  fs.cpSync(src, dst, { recursive: true, force: true });
}

export function rmrf(p) {
  fs.rmSync(p, { recursive: true, force: true });
}

export function sha1(text) {
  return createHash('sha1').update(text).digest('hex');
}

/** True when p is a symlink / Windows junction / any reparse point. */
export function isLink(p) {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Real path when it exists, otherwise the lexically resolved path. */
export function realOrResolved(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/** Compare two paths the way the filesystem does (case-insensitive on Windows, symlink-aware). */
export function samePath(a, b) {
  if (!a || !b) return false;
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  return norm(realOrResolved(a)) === norm(realOrResolved(b));
}

/** True when child is inside parent (or equal to it), following symlinks when they resolve. */
export function isUnder(child, parent) {
  if (!child || !parent) return false;
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const c = norm(realOrResolved(child));
  const p = norm(realOrResolved(parent));
  return c === p || c.startsWith(p + path.sep);
}

export function linkTarget(p) {
  try {
    return path.resolve(fs.realpathSync(p));
  } catch {
    // A dangling link cannot be realpath'd, but readlink still reports where it pointed.
    try {
      return path.resolve(path.dirname(p), fs.readlinkSync(p));
    } catch {
      return null;
    }
  }
}
