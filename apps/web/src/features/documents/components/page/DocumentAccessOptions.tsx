'use client';

import { TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useShell } from '@/context/shellContext';
import { Button } from '@/components/ui/button';
import type { DocumentAccessMode } from '../../utils/documentAccess';
import DocumentAccessOption from './DocumentAccessOption';
import DocumentAccessPeople from './DocumentAccessPeople';

// Who can open the page, for its owner: the same people as the page above (a subpage only), the
// whole project, chosen people, or the owner alone.
export default function DocumentAccessOptions({
  projectKey,
  memberIds,
  inheritHint,
  moreOpen,
  mode,
  pending,
  disabled,
  pickerOpen,
  onPickerOpenChange,
  onPick,
  onConfirm,
  onCancel,
  onMembersChange,
}: {
  projectKey: string;
  memberIds: string[];
  // What the page would follow, shown under "Same as the page above"; null on a top-level page.
  inheritHint: string | null;
  // The page is open to people the page above hides from.
  moreOpen: boolean;
  mode: DocumentAccessMode;
  pending: DocumentAccessMode | null;
  disabled: boolean;
  pickerOpen: boolean;
  onPickerOpenChange: (open: boolean) => void;
  onPick: (visibility: DocumentAccessMode) => void;
  onConfirm: () => void;
  onCancel: () => void;
  onMembersChange: (memberIds: string[]) => void;
}) {
  const t = useTranslations('documents');
  const tCommon = useTranslations('common');
  const { project } = useShell();
  const option = (visibility: DocumentAccessMode, label: string, hint?: string) => (
    <DocumentAccessOption
      visibility={visibility}
      label={label}
      hint={hint}
      checked={mode === visibility}
      disabled={disabled}
      onSelect={onPick}
    />
  );

  return (
    <>
      <div role="radiogroup" aria-label={t('access.whoCanOpen')} className="flex flex-col">
        {inheritHint !== null && option('inherit', t('access.samePageAbove'), inheritHint)}
        {option('public', t('access.everyoneIn', { project: project?.project.name ?? '' }))}
        {option('restricted', t('access.specificPeople'))}
        {mode === 'restricted' && pending === null && (
          <DocumentAccessPeople
            projectKey={projectKey}
            memberIds={memberIds}
            disabled={disabled}
            open={pickerOpen}
            onOpenChange={onPickerOpenChange}
            onChange={onMembersChange}
          />
        )}
        {option('private', t('access.onlyYou'))}
      </div>
      {moreOpen && pending === null && (
        <p className="mt-2 text-[13px] leading-[1.45] text-muted-foreground">
          {t('access.moreOpen')}
        </p>
      )}
      {pending && (
        <div className="mt-2 flex flex-col gap-2 rounded-md bg-warning/12 px-3 py-2.5 text-[13px]">
          <p className="flex gap-2">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" />
            {t('access.turnsOffLink')}
          </p>
          <div className="flex flex-wrap justify-end gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2.5 text-[13px] text-muted-foreground"
              onClick={onCancel}
            >
              {tCommon('cancel')}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={disabled}
              className="h-7 px-2.5 text-[13px]"
              onClick={onConfirm}
            >
              {t('access.turnOffLink')}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
