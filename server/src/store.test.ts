import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MIGRATIONS, Store } from './store.js';

describe('Store', () => {
  it('applies migrations once and records them', () => {
    const store = new Store(':memory:');
    expect(store.appliedMigrations().map((m) => m.id)).toEqual(MIGRATIONS.map((m) => m.id));
    store.close();
  });

  it('is idempotent across reopen of a file database', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-store-'));
    try {
      const file = path.join(dir, 'nested', 'console.db');
      new Store(file).close();
      const again = new Store(file);
      expect(again.appliedMigrations()).toHaveLength(MIGRATIONS.length);
      again.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
