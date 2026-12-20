type TextNode = { type: string; value?: string; children?: readonly TextNode[] }

/** The words a link's Markdown gives it. */
export function linkText(node: TextNode | undefined): string {
  return node?.value ?? node?.children?.map(linkText).join('') ?? ''
}

const WEB_ADDRESS = /^https?:\/\//i
const NUMBERED =
  /^(?:(?:pull request|merge request|pr|mr|issue)\s*)?(?:[\w.-]+(?:\/[\w.-]+)*)?[#!]\d+$/i

/** Words that only point (`PR #12`, the address itself), which the real title can replace. */
export function isPointerText(text: string): boolean {
  const words = text.trim()
  return WEB_ADDRESS.test(words) || NUMBERED.test(words)
}
