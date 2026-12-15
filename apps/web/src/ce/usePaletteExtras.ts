import type { CrossProjectIssueHit } from '@/lib/api/endpoints/issues';

export interface PaletteDocument {
  id: number;
  title: string;
  icon: string | null;
  isPrivate: boolean;
  projectId: number;
}

export interface PaletteExtras {
  // False while the extra hits of the search are on their way; the palette waits for them.
  answered: boolean;
  // The group whose extra hit is a clear match; its extra hits come before its text matches.
  leads: 'issues' | 'documents' | null;
  // Hits the text search may miss, best first. The palette merges them into its groups.
  issues: CrossProjectIssueHit[];
  documents: PaletteDocument[];
}

// The hits a build adds to the palette's search for `query`. A self-hosted instance adds none.
export default function usePaletteExtras(_query: string): PaletteExtras {
  return { answered: true, leads: null, issues: [], documents: [] };
}
