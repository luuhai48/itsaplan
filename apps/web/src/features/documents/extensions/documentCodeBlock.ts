import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { common, createLowlight } from 'lowlight';
import DocumentCodeBlock from '../components/DocumentCodeBlock';

const lowlight = createLowlight(common);

// A ```chart block is drawn as its chart; the page still stores the fence as written.
export const DocumentCodeBlockView = CodeBlockLowlight.extend({
  addNodeView() {
    return ReactNodeViewRenderer(DocumentCodeBlock, {
      stopEvent: ({ event }) =>
        event.target instanceof Element && event.target.closest('[data-chart-control]') !== null,
    });
  },
}).configure({ lowlight });
