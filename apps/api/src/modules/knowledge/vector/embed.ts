// The vectors the vector schema stores.
export const DIMENSIONS = 1024;

const BATCH = 32;
const TIMEOUT_MS = 30_000;

// The embedding server, or null when EMBEDDING_URL is unset. The operator sets the URL, so it is
// called with plain fetch and not through @repo/net.
export function embeddingUrl(): string | null {
  return process.env.EMBEDDING_URL?.replace(/\/+$/, '') || null;
}

// Embeds texts with an OpenAI-compatible /embeddings route, in order. The request names no model:
// the server serves one.
export async function embed(texts: string[]): Promise<number[][]> {
  const url = embeddingUrl();
  if (!url) throw new Error('EMBEDDING_URL is not set');
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    vectors.push(...(await embedBatch(url, texts.slice(i, i + BATCH))));
  }
  return vectors;
}

async function embedBatch(url: string, input: string[]): Promise<number[][]> {
  const key = process.env.EMBEDDING_API_KEY;
  const response = await fetch(`${url}/embeddings`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(key ? { authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify({ input }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`The embedding server answered ${response.status}`);
  }
  const body = (await response.json()) as { data?: { index: number; embedding: number[] }[] };
  const data = [...(body.data ?? [])].sort((a, b) => a.index - b.index);
  if (data.length !== input.length || data.some((row) => row.embedding?.length !== DIMENSIONS)) {
    throw new Error(`The embedding server did not return ${input.length} vectors of ${DIMENSIONS}`);
  }
  return data.map((row) => row.embedding);
}
