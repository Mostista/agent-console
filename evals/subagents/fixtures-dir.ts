/** Where the reference apps, seeds and libraries of the scenarios live (evals/subagents/fixtures). */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIXTURES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
