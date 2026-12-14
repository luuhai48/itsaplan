import { describe, expect, it } from 'bun:test';
import { chunkText } from '../../vector/chunk';

const paragraph = (word: string, n: number) => Array(n).fill(word).join(' ') + '.';

describe('chunkText', () => {
  it('keeps a short source in one chunk that starts with the title', () => {
    const chunks = chunkText('Acme', 'Contact: Lan, head of sales.');
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.content).toBe('Acme\n\nContact: Lan, head of sales.');
    expect(chunks[0]!.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('indexes the title alone when there is no text, and nothing when both are empty', () => {
    expect(chunkText('Acme', '  ').map((c) => c.content)).toEqual(['Acme']);
    expect(chunkText('', '')).toEqual([]);
  });

  it('splits on headings and paragraphs, keeps every chunk under the size, and overlaps', () => {
    const text = [
      '## Contacts',
      paragraph('lan', 150),
      '## Contract',
      paragraph('renewal', 100),
      paragraph('price', 150),
    ].join('\n\n');
    const chunks = chunkText('Acme', text);
    expect(chunks.length).toBeGreaterThan(2);
    for (const { content } of chunks) {
      expect(content.startsWith('Acme\n\n')).toBe(true);
      expect(content.length).toBeLessThanOrEqual(1_200);
    }
    const [first, second] = chunks.map((c) => c.content.slice('Acme\n\n'.length));
    expect(second!.slice(0, 200)).toContain(first!.slice(-40));
  });

  it('cuts a long text with no breaks', () => {
    const chunks = chunkText('Log', 'x'.repeat(5_000));
    expect(chunks.length).toBeGreaterThanOrEqual(5);
    for (const { content } of chunks) expect(content.length).toBeLessThanOrEqual(1_200);
  });

  it('gives the same text the same hash', () => {
    expect(chunkText('A', 'b')[0]!.contentHash).toBe(chunkText('A', 'b')[0]!.contentHash);
    expect(chunkText('A', 'b')[0]!.contentHash).not.toBe(chunkText('A', 'c')[0]!.contentHash);
  });
});
