import {
  buildSearchHighlightSegments,
  type SearchHighlightSegment,
} from '../application/contracts';

export interface HighlightedTextProps {
  readonly text: string;
  readonly normalizedTerm: string;
}

export function HighlightedText({ text, normalizedTerm }: HighlightedTextProps) {
  const segments: readonly SearchHighlightSegment[] = buildSearchHighlightSegments(
    text,
    normalizedTerm,
  );

  return (
    <>
      {segments.map((segment, index) =>
        segment.matched ? (
          <mark
            key={`${index}-${segment.text}`}
            className="rounded bg-primary/20 px-0.5 font-semibold text-foreground"
          >
            {segment.text}
          </mark>
        ) : (
          <span key={`${index}-${segment.text}`}>{segment.text}</span>
        ),
      )}
    </>
  );
}
