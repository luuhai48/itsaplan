import { useTranslations } from 'next-intl';
import ConfirmDialog from '@/components/common/overlay/ConfirmDialog';

export default function KnowledgeDeleteDialog({
  title,
  onClose,
  onDelete,
}: {
  title: string;
  onClose: () => void;
  onDelete: () => Promise<void>;
}) {
  const t = useTranslations('zuna.knowledge');

  return (
    <ConfirmDialog
      title={t('deleteTitle')}
      confirmLabel={t('deletePermanently')}
      onClose={onClose}
      onConfirm={onDelete}
    >
      <p className="text-sm text-muted-foreground">
        {t('deleteDescription', { title: title.trim() || t('untitled') })}
      </p>
    </ConfirmDialog>
  );
}
