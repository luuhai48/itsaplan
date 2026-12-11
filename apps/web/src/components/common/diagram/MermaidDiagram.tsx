'use client';

import { useEffect, useId, useState } from 'react';
import { useTheme } from 'next-themes';
import { Skeleton } from '@/components/ui/skeleton';

type Rendered = { svg: string } | { error: string } | null;

// Draws a Mermaid diagram from its source. mermaid is imported in the effect, so only a
// page that holds a diagram downloads it. Any editor writes the source, so `strict`
// drops click handlers and labels are SVG text rather than HTML.
export default function MermaidDiagram({
  source,
  onError,
}: {
  source: string;
  onError?: (message: string | null) => void;
}) {
  const id = `mermaid-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme === 'dark';
  const [rendered, setRendered] = useState<Rendered>(null);

  useEffect(() => {
    let current = true;
    void (async () => {
      const { default: mermaid } = await import('mermaid');
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: dark ? 'dark' : 'neutral',
        htmlLabels: false,
      });
      try {
        const { svg } = await mermaid.render(id, source);
        if (current) setRendered({ svg });
      } catch (error) {
        // A failed render leaves its scratch element in the body.
        document.getElementById(`d${id}`)?.remove();
        if (current) setRendered({ error: error instanceof Error ? error.message : String(error) });
      }
    })();
    return () => {
      current = false;
    };
  }, [id, source, dark]);

  const error = rendered && 'error' in rendered ? rendered.error : null;
  useEffect(() => onError?.(error), [error, onError]);

  if (!rendered) return <Skeleton className="h-40 w-full" />;
  if ('error' in rendered) return null;
  return (
    <div
      dir="ltr"
      className="flex justify-center overflow-x-auto [&_svg]:h-auto [&_svg]:max-w-full"
      dangerouslySetInnerHTML={{ __html: rendered.svg }}
    />
  );
}
