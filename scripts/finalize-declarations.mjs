import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

async function finalize(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await finalize(path);
    else if (entry.name.endsWith('.d.ts')) {
      const source = await readFile(path, 'utf8');
      // NodeNext consumers require explicit relative extensions. TypeScript resolves .js to .d.ts.
      const output = source.replace(/(from\s*['"]|import\(['"])(\.{1,2}(?:\/[^'"]+)?)(['"])/g, (_all, prefix, specifier, suffix) => prefix + (specifier === '.' || specifier === '..' ? specifier + '/index.js' : specifier.endsWith('.js') ? specifier : specifier + '.js') + suffix);
      await writeFile(path, output);
    }
  }
}
await finalize('dist/sdk/types');
console.log('Declaration imports finalized for ES module consumers.');
