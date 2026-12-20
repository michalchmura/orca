// The link an agent writes to an item (`[words](item:<n>)`, or `item:<n>#e<id>` for one of its
// comments), and what a link target names. What
// becomes of those links before text leaves (connector-contract item-links.ts) is decided in main.

const ITEM_TARGET = /^item:([1-9]\d{0,9})(?:#(e\d{1,15}))?$/

/** The link an agent writes for an item: its title on one line as the words. */
export function botItemReference(title: string, number: number): string {
  const words = title
    .replace(/[[\]]/g, (bracket) => (bracket === '[' ? '(' : ')'))
    // A backslash would escape what follows it, even the link's closing bracket.
    .replace(/\\/g, '\\\\')
    .replace(/\s+/g, ' ')
    .trim()
  return `[${words || `#${number}`}](item:${number})`
}

/** The item number an `item:` link target names, else null. */
export function botItemReferenceNumber(target: string | null | undefined): number | null {
  const match = ITEM_TARGET.exec(target ?? '')
  return match ? Number(match[1]) : null
}

/** The comment an `item:<number>#e<id>` link target names, by its event id; null for the item itself. */
export function botItemReferenceEvent(target: string | null | undefined): string | null {
  return ITEM_TARGET.exec(target ?? '')?.[2] ?? null
}
