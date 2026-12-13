import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolveConfig } from 'vite';

describe('credential isolation', () => {
  it('does not expose the private provider key through Vite', async () => {
    const previous = process.env.TWELVE_DATA_API_KEY;
    process.env.TWELVE_DATA_API_KEY = 'test-secret-do-not-bundle';
    try {
      const config = await resolveConfig({}, 'build');
      expect(Object.values(config.env)).not.toContain('test-secret-do-not-bundle');
      expect(config.env.TWELVE_DATA_API_KEY).toBeUndefined();
    } finally {
      if (previous === undefined) delete process.env.TWELVE_DATA_API_KEY;
      else process.env.TWELVE_DATA_API_KEY = previous;
    }
  });
  it('excludes credentials and raw transcripts from version control', () => {
    const ignored = readFileSync('.gitignore', 'utf8').split(/\r?\n/);
    expect(ignored).toContain('.env*');
    expect(ignored).toContain('ai-transcripts/');
  });
});
