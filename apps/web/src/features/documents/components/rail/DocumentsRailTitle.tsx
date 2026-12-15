import { useRef, useState } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

// A page title on one line. When the rail cuts it, hovering shows the whole title.
export default function DocumentsRailTitle({ title }: { title: string }) {
  const span = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <Tooltip
      delayDuration={500}
      open={open}
      onOpenChange={(next) =>
        setOpen(
          next && span.current !== null && span.current.scrollWidth > span.current.clientWidth,
        )
      }
    >
      <TooltipTrigger asChild>
        <span ref={span} className="min-w-0 flex-1 truncate" dir="auto">
          {title}
        </span>
      </TooltipTrigger>
      <TooltipContent side="right" className="max-w-80 break-words" dir="auto">
        {title}
      </TooltipContent>
    </Tooltip>
  );
}
