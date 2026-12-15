import { createHash } from 'node:crypto';

export interface Chunk {
  content: string;
  contentHash: string;
}

// About 300 tokens of bge-m3 per chunk: small enough that one chunk is about one thing.
const SIZE = 1_200;
const OVERLAP = 150;

// Splits a source into chunks for the vector index. Each chunk starts with the title, so a chunk
// found alone still says what it is about. The title is also a chunk of its own, first: in a long
// chunk the text outweighs it, and a query that names the topic would not find the source. The
// text is split on headings, then paragraphs, then sentences; a piece longer than SIZE with none
// of those is cut.
export function chunkText(title: string, text: string): Chunk[] {
  const heading = title.trim();
  const room = SIZE - heading.length - 2;
  const pieces = split(text.trim(), room);
  if (pieces.length === 0) return heading ? [chunk(heading)] : [];

  const chunks: string[] = [];
  let current = '';
  for (const piece of pieces) {
    if (current && current.length + piece.length + 2 > room) {
      chunks.push(current);
      const overlap = tail(current);
      current = overlap.length + piece.length + 2 <= room ? overlap : '';
    }
    current = current ? `${current}\n\n${piece}` : piece;
  }
  if (current) chunks.push(current);
  const bodies = chunks.map((body) => chunk(heading ? `${heading}\n\n${body}` : body));
  return heading ? [chunk(heading), ...bodies] : bodies;
}

function chunk(content: string): Chunk {
  return { content, contentHash: createHash('sha256').update(content).digest('hex') };
}

// The end of the previous chunk that the next one repeats, from a word boundary.
function tail(text: string): string {
  if (text.length <= OVERLAP) return text;
  const end = text.slice(-OVERLAP);
  const space = end.indexOf(' ');
  return space === -1 ? end : end.slice(space + 1);
}

const SEPARATORS = [/\n(?=#{1,6} )/, /\n\s*\n/, /(?<=[.!?])\s+/];

function split(text: string, room: number, level = 0): string[] {
  if (!text) return [];
  if (text.length <= room) return [text];
  const separator = SEPARATORS[level];
  if (!separator) {
    const parts: string[] = [];
    for (let i = 0; i < text.length; i += room) parts.push(text.slice(i, i + room));
    return parts;
  }
  return text
    .split(separator)
    .map((part) => part.trim())
    .filter(Boolean)
    .flatMap((part) => split(part, room, level + 1));
}
