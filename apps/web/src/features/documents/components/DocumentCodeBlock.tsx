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
import { parseChartSpec } from '@/utils/chartSpec';

// A code block, or the chart a ```chart block holds. A block whose JSON is not a chart
// spec stays code, so a half-written spec can still be edited.
export default function DocumentCodeBlock({ node, editor }: NodeViewProps) {
  const t = useTranslations('documents.chart');
  const [editing, setEditing] = useState(false);
  // The page turns editable after the node view mounts, so it is read as state.
  const editable = useEditorState({ editor, selector: ({ editor }) => editor.isEditable });
  const language = (node.attrs.language as string | null) ?? null;
  const source = node.textContent;
  const spec = useMemo(
    () => (language === 'chart' ? parseChartSpec(source) : null),
    [language, source],
  );
  const showChart = spec !== null && !editing;

  return (
    <NodeViewWrapper className="relative">
      {spec && editable && (
        <div data-chart-control contentEditable={false} className="mb-1 flex justify-end">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            onClick={() => setEditing((value) => !value)}
          >
            {editing ? t('showChart') : t('editSource')}
          </Button>
        </div>
      )}
      {showChart && (
        <div contentEditable={false} className="my-2">
          <ChartBlock spec={spec} source={source} />
        </div>
      )}
      <pre className={showChart ? 'hidden' : undefined}>
        <NodeViewContent<'code'>
          as="code"
          className={language ? `language-${language}` : undefined}
        />
      </pre>
    </NodeViewWrapper>
  );
}
