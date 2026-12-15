import { cn } from '@/lib/utils';
import { DOCUMENT_ACCESS_MODE_ICON, type DocumentAccessMode } from '../../utils/documentAccess';

export default function DocumentAccessOption({
  visibility,
  label,
  hint,
  checked,
  disabled,
  onSelect,
}: {
  visibility: DocumentAccessMode;
  label: string;
  hint?: string;
  checked: boolean;
  disabled: boolean;
  onSelect: (visibility: DocumentAccessMode) => void;
}) {
  const Icon = DOCUMENT_ACCESS_MODE_ICON[visibility];
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onSelect(visibility)}
      className="-mx-1.5 flex w-[calc(100%+12px)] items-center gap-2.5 rounded-md px-2 py-[7px] text-start transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{label}</span>
        {hint && (
          <span className="truncate text-xs text-muted-foreground" dir="auto">
            {hint}
          </span>
        )}
      </span>
      <span
        aria-hidden
        className={cn(
          'size-4 shrink-0 rounded-full shadow-[inset_0_0_0_1.5px_var(--color-input)] transition-shadow',
          checked && 'shadow-[inset_0_0_0_5px_var(--color-primary)]',
        )}
      />
    </button>
  );
}
