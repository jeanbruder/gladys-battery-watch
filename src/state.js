// -----------------------------------------------------------------------------
// Persistent state, stored in /data (the only writable volume of the sandbox).
//
//   identity  what the state belongs to (Gladys address, key, thresholds): a
//             change starts a new silent baseline
//   baselined false until the first successful read: that read only records
//             the situation, it must never notify
//   states    severity of each battery device (id -> { severity })
//   seen      last sign of life of each device (id -> ms), for the silence check
//   entries   the battery devices of the last read (the widget and the scene
//             action use them without calling Gladys)
//   checkedAt ISO date of the last successful read
// -----------------------------------------------------------------------------

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const MAX_ENTRIES = 500;

export function emptyState(identity = '') {
  return { identity, baselined: false, states: {}, seen: {}, entries: [], checkedAt: null };
}

export class StateStore {
  /** @param {string} dir directory holding state.json (default: /data) */
  constructor(dir = process.env.DATA_DIR ?? '/data') {
    this.file = path.join(dir, 'state.json');
    this.state = emptyState();
  }

  async load() {
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8'));
      this.state = {
        ...emptyState(),
        ...parsed,
        states: parsed.states && typeof parsed.states === 'object' ? parsed.states : {},
        seen: parsed.seen && typeof parsed.seen === 'object' ? parsed.seen : {},
        entries: Array.isArray(parsed.entries) ? parsed.entries.slice(0, MAX_ENTRIES) : [],
      };
    } catch {
      // Missing or corrupt file: start clean (the next read is a silent baseline).
      this.state = emptyState();
    }
    return this.state;
  }

  async save() {
    // Write then rename: a crash never leaves a half-written file.
    await mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify(this.state), 'utf8');
    await rename(tmp, this.file);
  }
}
