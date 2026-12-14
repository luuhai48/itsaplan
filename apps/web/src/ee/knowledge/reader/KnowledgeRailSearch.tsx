import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/input';

export default function KnowledgeRailSearch({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('zuna.knowledge');
  return (
    <label className="relative mx-3 mt-1 mb-2 block shrink-0">
      <span className="sr-only">{t('searchKnowledge')}</span>
      <Search
        className="pointer-events-none absolute start-2.25 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        type="search"
        value={value}
        autoComplete="off"
        placeholder={t('searchKnowledge')}
        className="h-8 border-transparent bg-muted/80 ps-7.5 shadow-none hover:bg-muted focus-visible:border-input focus-visible:bg-background focus-visible:ring-0"
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
