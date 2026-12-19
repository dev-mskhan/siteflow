import React from 'react';

function renderInline(text: string): React.ReactNode[] {
  // Split on **bold** and `code` tokens cleanly
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[var(--ink)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="border border-[var(--hairline-2)] bg-[var(--surface-2)] px-1 py-0.5 font-mono text-[12px] text-[var(--ink)]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    // Strip any stray unpaired ** markers
    return <React.Fragment key={idx}>{part.replace(/\*\*/g, '')}</React.Fragment>;
  });
}

export const FormattedAIMessage: React.FC<{ content: string }> = ({ content }) => {
  const lines = content.split('\n');

  return (
    <div className="space-y-1.5 text-sm leading-6 text-[var(--ink)]">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) {
          return <div key={idx} className="h-1" />;
        }

        const headingMatch = /^#{1,3}\s+(.+)$/.exec(line);
        if (headingMatch) {
          return (
            <p key={idx} className="pt-1.5 font-semibold text-[var(--ink)]">
              {renderInline(headingMatch[1]!)}
            </p>
          );
        }

        const numberedMatch = /^(\d+)\.\s+(.+)$/.exec(line);
        if (numberedMatch) {
          return (
            <div key={idx} className="flex gap-2 pl-1">
              <span className="font-mono text-xs font-medium text-[var(--muted)] shrink-0 mt-0.5">
                {numberedMatch[1]}.
              </span>
              <div className="min-w-0 flex-1">{renderInline(numberedMatch[2]!)}</div>
            </div>
          );
        }

        const bulletMatch = /^[-*•]\s+(.+)$/.exec(line);
        if (bulletMatch) {
          return (
            <div key={idx} className="flex gap-2 pl-2">
              <span className="text-[var(--muted)] shrink-0">•</span>
              <div className="min-w-0 flex-1">{renderInline(bulletMatch[1]!)}</div>
            </div>
          );
        }

        return <p key={idx}>{renderInline(line)}</p>;
      })}
    </div>
  );
};
