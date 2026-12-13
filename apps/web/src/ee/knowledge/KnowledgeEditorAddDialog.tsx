'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import Avatar from '@/components/common/Avatar';
import Modal from '@/components/common/overlay/Modal';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useWorkspaceManagerCandidatesQuery } from '@/services/workspaces.service';
import { useSetKnowledgeEditors } from './useKnowledge';

// The people of the workspace's teams who are not its owner or an admin: the same people an
// admin is picked from, since the owner and admins edit anyway.
export default function KnowledgeEditorAddDialog({
  workspaceId,
  editorIds,
  onClose,
}: {
  workspaceId: number;
  editorIds: string[];
  onClose: () => void;
}) {
  const t = useTranslations('zuna.knowledge');
  const [search, setSearch] = useState('');
  const term = useDebouncedValue(search.trim(), 300);
  const candidates = (useWorkspaceManagerCandidatesQuery(workspaceId, term).data ?? []).filter(
    (person) => !editorIds.includes(person.userId),
  );
  const setEditors = useSetKnowledgeEditors(workspaceId);

  async function pick(userId: string, name: string) {
    await setEditors.mutateAsync([...editorIds, userId]);
    toast.success(t('editorAdded', { name }));
    onClose();
  }

  return (
    <Modal title={t('addEditor')} description={t('addEditorHint')} onClose={onClose}>
      <Command shouldFilter={false} className="rounded-md border">
        <CommandInput value={search} onValueChange={setSearch} placeholder={t('search')} />
        <CommandList>
          <CommandEmpty>{t('noCandidates')}</CommandEmpty>
          {candidates.map((person) => {
            const name = person.name || person.email;
            return (
              <CommandItem
                key={person.userId}
                value={person.userId}
                disabled={setEditors.isPending}
                onSelect={() => void pick(person.userId, name)}
              >
                <Avatar name={name} image={person.image} className="size-6 text-[10px]" />
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <span className="truncate text-xs text-muted-foreground">{person.email}</span>
              </CommandItem>
            );
          })}
        </CommandList>
      </Command>
    </Modal>
  );
}
