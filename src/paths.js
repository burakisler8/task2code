import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Projenin kök klasörü. Döngüsel içe aktarmayı önlemek için config.js'ten ayrı tutulur. */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
