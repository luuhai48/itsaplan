import Markdown from '@/components/common/Markdown';

export function SettingsScheduleRunBlock({
  label,
  value,
  markdown = false,
}: {
  label: string;
  value: string;
  markdown?: boolean;
}) {
  return (
    <div className="space-y-1">
      <p className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </p>
      {markdown ? (
        <div className="overflow-x-auto rounded-md bg-muted p-3">
          <Markdown>{value}</Markdown>
        </div>
      ) : (
        <pre className="overflow-x-auto rounded-md bg-muted p-3 font-sans whitespace-pre-wrap">
          {value}
        </pre>
      )}
    </div>
  );
}
