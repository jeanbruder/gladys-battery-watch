// -----------------------------------------------------------------------------
// The Gladys API key obtained by the "Link Gladys" action, kept in /data (mode
// 600). It is bound to the Gladys address it was created for: changing the
// address in the configuration never sends it to another host.
// -----------------------------------------------------------------------------

import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export class KeyStore {
  constructor(dir = process.env.DATA_DIR ?? '/data', { now = Date.now } = {}) {
    this.dir = dir;
    this.now = now;
    this.file = path.join(dir, 'gladys-api-key.json');
    this.stored = null;
  }

  async load() {
    try {
      const data = JSON.parse(await readFile(this.file, 'utf8'));
      this.stored = data?.key && data?.origin ? data : null;
    } catch {
      this.stored = null;
    }
  }

  /** The stored key if it was created for this Gladys address, otherwise null. */
  keyFor(base) {
    return this.stored && base && this.stored.origin === base ? this.stored.key : null;
  }

  async save(origin, key) {
    await mkdir(this.dir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify({ origin, key, savedAt: this.now() }), { mode: 0o600 });
    await chmod(tmp, 0o600);
    await rename(tmp, this.file);
    this.stored = { origin, key };
  }

  async clear() {
    this.stored = null;
    await rm(this.file, { force: true });
  }
}
