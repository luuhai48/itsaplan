import type { CrossProjectIssueHit } from '@/lib/api/endpoints/issues';

export interface PaletteExtras {
  // False while the extra issues of the search are on their way; the palette waits for them.
  answered: boolean;
  // The best extra issue is a clear match, so the extra issues come before the text matches.
  confident: boolean;
  // Issues the text search may miss, best first. The palette merges them into its issue groups.
  issues: CrossProjectIssueHit[];
}

// The issues a build adds to the palette's search for `query`. A self-hosted instance adds none.
export default function usePaletteExtras(_query: string): PaletteExtras {
  return { answered: true, confident: false, issues: [] };
}
