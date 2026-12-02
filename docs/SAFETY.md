# File safety and local recovery (0.3.6)

Agentloom operates on its own source and generated files. It must not silently repair a harness,
overwrite a user's edits, or make a read command migrate data.

## Changes in this version

- `sync --dry-run` preflights skill and marketplace output without creating files, taking a writer
  lock, or changing either harness. It is a plan, not proof that later OS writes will succeed.
- Ordinary sync does not edit Codex `AGENTS.md`. Mirroring requires an explicit
  `memory.injectIntoCodexAgents: true`. Existing instruction blocks are retained when disabled.
- An explicitly enabled mirror refuses malformed/duplicate markers, preserves surrounding bytes,
  checks for concurrent edits, and keeps a content-addressed preimage beside the file.
- Generated skills and marketplace output have `.agentloom-managed.json` ownership hashes. Local
  edits, deletions, unknown files and symlink resources cause a conflict before replacement.
  Initial adoption of an older output is allowed only when existing files match the planned bytes.
  Merge manual changes into the source; do not delete the manifest to bypass a conflict.
- Text, JSON and binary output use a same-directory temporary file and atomic rename. Identical
  content is not rewritten, so harness file watchers are not triggered by unchanged skill files.
  Existing malformed JSON is an error, never an empty-store fallback.
- Shared-memory rewrites retain existing `authority` metadata. New bodies containing an H2
  (`##`) record delimiter and multiline tags are rejected before writing; use `###` or plain text
  in bodies. This keeps the existing storage format compatible with older clients and avoids
  silently splitting one note into several records. No on-disk memory-format migration is done.
- CLI mutations and MCP memory writes share an exclusive writer lock. A busy writer is reported;
  it is never silently overwritten. `agentloom unlock` only releases a lock whose PID has exited.
  It refuses a live/unknown owner. PID reuse may conservatively require further inspection.
- `operations.jsonl` records timestamp, PID, operation, outcome, paths and SHA256 before/after hashes.
  It does not contain file bodies or config values. It covers operations through the CLI/MCP, not
  arbitrary external editors. If the audit file cannot be written, stderr reports the failure.
- DSH link operations honor `writable:false` / `mode:none`, validate names and preserve links
  retargeted by the user. No real skill directory is taken over. `--force` is an explicit override
  for link replacement, not permission to replace a real directory.
- Read commands no longer migrate/delete `~/.agent-hub`. The explicit migration helper preserves
  the original directory. `doctor` and `codex info` do not create directories or rebuild artifacts.
- Sync installs the CLI, package metadata and MCP modules under `~/.agentloom/runtime`. DSH prefers
  this runtime over an authoring workspace; moving/cleaning a workspace no longer removes the CLI.
  The DSH package itself must also be installed at a stable path, not a relative link outside a
  profile that will break if the profile is moved. Doctor detects broken package links.
- Reading a stale memory index recommends `memory index`, not a full skill/MCP sync. DSH schema
  discovery uses the current profile rather than borrowing a package from an unrelated profile.

## Failure and recovery boundaries

Sync preflights all skill plans and the marketplace before writing. This is **not a multi-file
transaction**: a later disk-full, sharing violation, process termination or harness-side failure
may leave part of a sync applied. An atomic file write preserves the old file if replacement
fails; it does not roll back earlier files. Keep a backup before upgrading, examine the failed
operation and conflicts, restore affected generated files from the backup, then retry. Do not
use force or remove a manifest merely to turn an error into success.

Locks serialize new agentloom writers, not other programs or already running pre-upgrade MCP
processes. Installed code is used by newly started processes; reconnect/reload a harness integration
after upgrading when it is idle. Never kill a running agent task merely to refresh the plugin.

These safeguards do not establish that every DSH or Codex failure is caused by agentloom. Capture
the failing action, local time/timezone, full error and relevant app log before attributing a
conversation-creation failure to a particular plugin. Empty session headers alone are not proof
of a failed create call.

## Verification

Run `npm test` and `npm run verify`. Regression coverage includes the real CLI, stable DSH runtime
fallback, marker corruption, Windows junctions, writer contention/crash recovery, corrupt stores,
unchanged mtimes, generated-file conflicts and failed atomic replacement. These tests do not
replace a real DSH/Codex conversation-creation check on the installed desktop.
