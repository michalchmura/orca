import type { ReactNode } from 'react'
import { cn } from '@/lib/class-names'

// One line: the title ends in an ellipsis, and the state floats at the end so it never does. No flex
// box, which Chromium copies with line breaks; `clip`, not `hidden`, keeps it on the text's baseline.
// A letter stays free beside a full-width pill, so a comma or bracket after it does not start the next line.
const PILL =
  'inline-block max-w-[min(100%-1em,34em)] overflow-clip rounded-[0.4em] border border-chat-foreground/15 bg-chat-foreground/[0.025] px-[0.4em] align-baseline leading-[1.3] font-normal text-ellipsis text-chat-foreground select-none transition-colors hover:border-chat-foreground/30 hover:bg-chat-foreground/[0.06]'
// Not a flex box either: a block inside one (a status dot) would copy as a line break too. Its
// contents sit out of the line, so no glyph's own line box can make one pill taller than another.
const GLYPH =
  'relative me-[0.35em] inline-block size-[1em] align-[-0.15em] [&>*]:absolute [&>*]:inset-0 [&>*]:m-auto [&>*]:size-full'

export type ReferencePillState = {
  label: string
  /** The text color that goes with it. */
  tone: string
}

/** A reference as one line of one height: its state's icon, a short reference, its title, and the
 *  state in words. Copying gives the link's own text, `source`, and none of what the pill adds. */
export function NativeChatReferencePill({
  icon,
  face,
  project,
  reference,
  title,
  state,
  mark,
  source,
  ref
}: {
  icon: ReactNode
  /** Who or what it is, where that has a picture. */
  face?: ReactNode
  /** The project a reference is in, when it is not the chat's own. */
  project?: string | null
  reference?: string
  title?: string | null
  /** Null while nobody has confirmed a state. */
  state?: ReferencePillState | null
  /** A second, smaller fact that must not read as the state: CI. */
  mark?: ReactNode
  source: string
  ref?: React.Ref<HTMLSpanElement>
}): React.JSX.Element {
  return (
    // The copied text stays outside the flex box, whose items Chromium copies with line breaks.
    <span data-chat-reference="" className="whitespace-nowrap">
      <span aria-hidden data-copy-text="">
        {source}
      </span>
      <span ref={ref} className={PILL}>
        {state || mark ? (
          <span className="float-end ms-[0.35em]">
            {state ? <span className={cn('font-medium', state.tone)}>{state.label}</span> : null}
            {mark ? <span className="ms-[0.3em]">{mark}</span> : null}
          </span>
        ) : null}
        <span aria-hidden className={GLYPH}>
          {icon}
        </span>
        {face ? (
          <span aria-hidden className={GLYPH}>
            {face}
          </span>
        ) : null}
        {reference ? (
          <span className="me-[0.35em] text-chat-foreground/70 tabular-nums">
            {project ? (
              <span className="inline-block max-w-[10em] overflow-clip text-ellipsis align-baseline">
                {project}
              </span>
            ) : null}
            {reference}
          </span>
        ) : null}
        {title}
      </span>
    </span>
  )
}
