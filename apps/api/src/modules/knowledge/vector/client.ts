import { SQL } from 'bun';

let client: SQL | null | undefined;

// The vector database of knowledge base search, or null when VECTOR_DATABASE_URL is unset.
// Only the api reads it, so it uses Bun's client instead of a client in @repo/db.
export function vectorDb(): SQL | null {
  if (client === undefined) {
    const url = process.env.VECTOR_DATABASE_URL;
    client = url ? new SQL(url) : null;
  }
  return client;
}
