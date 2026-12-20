import { cpSync } from 'node:fs';

for (const directory of ['.next/static', 'public']) {
  cpSync(directory, `.next/standalone/${directory}`, { recursive: true });
}
