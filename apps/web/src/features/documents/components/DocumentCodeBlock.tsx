'use client';

import { useMemo, useState } from 'react';
import {
  NodeViewContent,
  NodeViewWrapper,
  useEditorState,
  type NodeViewProps,
} from '@tiptap/react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import ChartBlock from '@/components/common/chart/ChartBlock';
import MermaidDiagram from '@/components/common/diagram/MermaidDiagram';
import { parseChartSpec } from '@/utils/chartSpec';

// A code block, or what a ```chart or ```mermaid block draws. A block that does not
// draw stays code, so a half-written spec or diagram can still be edited.
export default function DocumentCodeBlock({ node, editor }: NodeViewProps) {
  const t = useTranslations('documents.chart');
  const [editing, setEditing] = useState(false);
  const [diagramError, setDiagramError] = useState<string | null>(null);
  // The page turns editable after the node view mounts, so it is read as state.
  const editable = useEditorState({ editor, selector: ({ editor }) => editor.isEditable });
  const language = (node.attrs.language as string | null) ?? null;
  const source = node.textContent;
  const spec = useMemo(
    () => (language === 'chart' ? parseChartSpec(source) : null),
    [language, source],
  );
  const diagram = language === 'mermaid' && source.trim() !== '';
  const drawn = (spec !== null || diagram) && !editing;
  const hideCode = drawn && !(diagram && diagramError);

  return (
    <NodeViewWrapper className="relative">
      {(spec || diagram) && editable && (
        <div data-chart-control contentEditable={false} className="mb-1 flex justify-end">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            onClick={() => setEditing((value) => !value)}
          >
            {editing ? t(diagram ? 'showDiagram' : 'showChart') : t('editSource')}
          </Button>
        </div>
      )}
      {drawn && (
        <div contentEditable={false} className="my-2">
          {spec ? (
            <ChartBlock spec={spec} source={source} />
          ) : (
            <MermaidDiagram source={source} onError={setDiagramError} />
          )}
        </div>
      )}
      <pre className={hideCode ? 'hidden' : undefined}>
        <NodeViewContent<'code'>
          as="code"
          className={language ? `language-${language}` : undefined}
        />
      </pre>
      {drawn && diagram && diagramError && (
        <p contentEditable={false} className="mt-1 text-xs text-destructive" dir="ltr">
          {t('diagramError')}: {diagramError}
        </p>
      )}
    </NodeViewWrapper>
  );
}
