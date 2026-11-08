import fs from 'node:fs';
import path from 'node:path';

/** What the workspace package.json holds: it only has to exist, so the nearest-package.json lookup stops here. */
export const WORKSPACE_PACKAGE_JSON = '{"name":"workspace","private":true}\n';

/**
 * Creates the workspace folder and, when it has no package.json, writes a minimal one. Without it Node finds the nearest
 * package.json above the folder: when the workspace sits under a repo with "type":"module", a worker's CommonJS `node x.js` fails.
 */
export function ensureWorkspaceDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'package.json');
  try {
    if (!fs.existsSync(file)) fs.writeFileSync(file, WORKSPACE_PACKAGE_JSON, { flag: 'wx' });
  } catch {
    // read-only or raced with a worker writing its own: either way there is a package.json or nothing we can do
  }
}
