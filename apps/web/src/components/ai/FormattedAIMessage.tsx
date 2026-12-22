import React from 'react';

function normalizeContent(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  let text = (fenced?.[1] ?? trimmed).trim();

  // If a stored message is raw or truncated JSON from the AI backend, extract readable text
  if (text.startsWith('{') && (text.includes('"summary"') || text.includes('"narrative"'))) {
    try {
      const parsed = JSON.parse(text) as {
        summary?: unknown;
        answer?: { narrative?: unknown; steps?: unknown; upgradeHint?: unknown };
      };
      if (typeof parsed.summary === 'string' && parsed.summary.trim()) {
        text = parsed.summary;
      } else {
        const parts: string[] = [];
        if (typeof parsed.answer?.narrative === 'string' && parsed.answer.narrative.trim()) {
          parts.push(parsed.answer.narrative.trim());
        }
        if (Array.isArray(parsed.answer?.steps)) {
          const steps = parsed.answer.steps
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .map((s, i) => `${i + 1}. ${s.trim()}`);
          if (steps.length > 0) parts.push(steps.join('\n'));
        }
        if (typeof parsed.answer?.upgradeHint === 'string' && parsed.answer.upgradeHint.trim()) {
          parts.push(parsed.answer.upgradeHint.trim());
        }
        if (parts.length > 0) text = parts.join('\n\n');
      }
    } catch {
      const decode = (v: string) =>
        v.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\t/g, '\t').replace(/\\\\/g, '\\');
      const summaryMatch = /"summary"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(text);
      const narrativeMatch = /"narrative"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(text);
      const partialMatch = /"(?:summary|narrative)"\s*:\s*"((?:\\.|[^"\\])*)$/.exec(text);
      if (summaryMatch?.[1]) text = decode(summaryMatch[1]);
      else if (narrativeMatch?.[1]) text = decode(narrativeMatch[1]);
      else if (partialMatch?.[1]) text = decode(partialMatch[1]);
    }
  }

  return text
    .replace(/<Steps[^>]*>/gi, '')
    .replace(/<\/Steps>/gi, '')
    .replace(/<Step\b[^>]*title="([^"]*)"[^>]*>/gi, '\n$1\n')
    .replace(/<Step\b[^>]*>/gi, '\n')
    .replace(/<\/Step>/gi, '\n');
}

function renderInline(text: string): React.ReactNode[] {
  // Split on `code` tokens cleanly and strip *, **, *** markdown emphasis markers
  const parts = text.split(/(`[^`]+`)/g);
  return parts.map((part, idx) => {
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
    const clean = part
      .replace(/\*{1,3}([^*\n]+)\*{1,3}/g, '$1')
      .replace(/\*+/g, '');
    return <React.Fragment key={idx}>{clean}</React.Fragment>;
  });
}

export const FormattedAIMessage: React.FC<{ content: string }> = ({ content }) => {
  const lines = normalizeContent(content).split('\n');

  return (
    <div className="space-y-1.5 text-sm leading-6 text-[var(--ink)]">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) {
          return <div key={idx} className="h-1" />;
        }

        const headingMatch = /^#{1,6}\s+(.+)$/.exec(line);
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
