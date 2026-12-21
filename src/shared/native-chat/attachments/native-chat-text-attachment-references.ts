import { hasBinaryFileExtension } from '../../file-preview/binary-file-extensions'
import {
  chatAttachmentParts,
  isAbsoluteChatPath,
  isChatAttachmentStorePath,
  type ChatAttachmentPart
} from './chat-attachment-tokens'
import {
  getMarkdownFenceRanges,
  type MarkdownFenceRanges
} from '../../markdown/markdown-fence-scanner'
import { isModuleAliasReference } from '../input/composer/module-alias-reference'
import { NATIVE_CHAT_PASTE_FOLDER } from '../input/composer/native-chat-paste-folder'
import { isDropStagingPath } from '../../file-import/drop-staging-ignore'
import { indexBacktickRuns } from '../transcript/images/native-chat-sent-image-prompt-markers'

export function isCommittedChatAttachmentCandidate(path: string): boolean {
  return !hasBinaryFileExtension(path) && isChatAttachmentStorePath(path)
}

export { isAbsoluteChatPath, isChatAttachmentStorePath, type ChatAttachmentPart }

type AttachmentScanOptions = {
  /** Prose writers end a sentence right after a path: an unquoted token leaves that punctuation as text. */
  sentencePunctuation?: boolean
  /** Code the caller's markdown parse found, sorted; the line scan below misses indented and quoted blocks. */
  codeRanges?: MarkdownFenceRanges
}

export function nativeChatTextAttachmentParts(
  text: string,
  structured: boolean,
  acceptPath: (path: string) => boolean = isCommittedChatAttachmentCandidate,
  options: AttachmentScanOptions = {}
): ChatAttachmentPart[] {
  return structured
    ? chatAttachmentParts(text, acceptPath, undefined, options.sentencePunctuation)
    : [{ text }]
}

export function chatTextAttachmentName(path: string, pastedText = 'Pasted text'): string {
  const name = path.split(/[\\/]/).at(-1) ?? path
  return /^orca-paste-.*\.txt$/.test(name) ? pastedText : name
}

// Pasted files, dropped-file copies, and the macOS drag originals behind them.
const TEMP_COPY_FOLDER = new RegExp(
  String.raw`[\\/](?:orca-paste-|${NATIVE_CHAT_PASTE_FOLDER}[\\/]|orca-drops(?:-\d+)?[\\/]orca-drop-|TemporaryItems[\\/]NSIRD_)`,
  'i'
)

/** Whether a path is where the person keeps the file, not a copy Orca or a drag made of it. */
export function isOriginalFilePath(path: string): boolean {
  return (
    isAbsoluteChatPath(path) &&
    !isChatAttachmentStorePath(path) &&
    !isDropStagingPath(path) &&
    !TEMP_COPY_FOLDER.test(path)
  )
}

/** The uppercased extension (`MD`, `HTML`), or `FILE` when there is none. */
export function nativeChatFileType(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? path
  const dot = name.lastIndexOf('.')
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toUpperCase() : 'FILE'
}

/** A reply card's name as Find counts it; null for a pasted text, whose card shows a translated label. */
export function nativeChatFindCardName(path: string): string | null {
  return chatTextAttachmentName(path, '') || null
}

const EDGE_BLANK_LINES = /^(?:[ \t]*\r?\n)+|(?:\r?\n[ \t]*)+$/g

export function isAttachmentCardPath(path: string): boolean {
  return (
    isChatAttachmentStorePath(path) || (isAbsoluteChatPath(path) && /\.[a-z0-9]{1,10}$/i.test(path))
  )
}

/** The text with these ranges, sorted by start, turned to spaces, so offsets still match. */
export function blankTextRanges(text: string, ranges: MarkdownFenceRanges): string {
  if (ranges.length === 0) {
    return text
  }
  const chunks: string[] = []
  let cursor = 0
  for (const [start, end] of ranges) {
    const nextStart = Math.max(cursor, start)
    if (end > nextStart) {
      if (nextStart > cursor) {
        chunks.push(text.slice(cursor, nextStart))
      }
      chunks.push(' '.repeat(end - nextStart))
      cursor = end
    }
  }
  if (cursor < text.length) {
    chunks.push(text.slice(cursor))
  }
  return chunks.join('')
}

function scanAttachmentParts(
  text: string,
  acceptPath: (path: string) => boolean = isAttachmentCardPath,
  options: AttachmentScanOptions = {}
): ChatAttachmentPart[] | null {
  if (!text.includes('@')) {
    return null
  }
  // Code quotes `@/alias` imports; blank fences then code spans so those aren't taken for files.
  const known = options.codeRanges ? blankTextRanges(text, options.codeRanges) : text
  let prose = blankTextRanges(known, getMarkdownFenceRanges(known))
  if (prose.includes('`')) {
    const runs = indexBacktickRuns(prose)
    const chunks: string[] = []
    let pos = 0
    for (const { 0: ticks, index } of prose.matchAll(/`+/g)) {
      const closeEnd = index >= pos ? runs.findClosing(index, ticks.length) : -1
      if (closeEnd !== -1) {
        if (index > pos) {
          chunks.push(prose.slice(pos, index))
        }
        chunks.push(' '.repeat(closeEnd - index))
        pos = closeEnd
      }
    }
    if (pos > 0) {
      if (pos < prose.length) {
        chunks.push(prose.slice(pos))
      }
      prose = chunks.join('')
    }
  }
  return nativeChatTextAttachmentParts(prose, true, acceptPath, options).map((part) =>
    part.path && isModuleAliasReference(part.text) && !isChatAttachmentStorePath(part.path)
      ? { text: part.text }
      : part
  )
}

export type ChatAttachmentSpan = { start: number; end: number; token: string; path: string }

/** Accepted `@` attachment spans outside markdown fences and inline code spans, in source order. */
export function nativeChatAttachmentSpans(
  text: string,
  acceptPath: (path: string) => boolean = isAttachmentCardPath
): ChatAttachmentSpan[] {
  const parts = scanAttachmentParts(text, acceptPath)
  if (!parts) {
    return []
  }
  const spans: ChatAttachmentSpan[] = []
  let offset = 0
  for (const part of parts) {
    const end = offset + part.text.length
    if (part.path) {
      spans.push({ start: offset, end, token: part.text, path: part.path })
    }
    offset = end
  }
  return spans
}

/** Carded attachment paths and the display text with their `@` tokens dropped (single scan). */
export function nativeChatAttachmentDisplay(
  text: string,
  acceptPath: (path: string) => boolean = isAttachmentCardPath,
  options: AttachmentScanOptions = {}
): { text: string; paths: string[] } {
  const parts = scanAttachmentParts(text, acceptPath, options)
  if (!parts) {
    return { text, paths: [] }
  }
  const seen = new Set<string>()
  const touchedLines = new Set<number>()
  let stripped = ''
  let offset = 0
  let line = 0
  let justDropped = false
  for (const part of parts) {
    const nextOffset = offset + part.text.length
    if (part.path) {
      seen.add(part.path)
      touchedLines.add(line)
      justDropped = true
    } else {
      const chunk = text.slice(offset, nextOffset)
      if (options.sentencePunctuation && justDropped && /^[.,;:!?)\]]/.test(chunk)) {
        // "See @path." reads "See." once the token is a card.
        stripped = stripped.replace(/[ \t]+$/, '')
      }
      stripped +=
        justDropped && (stripped === '' || /[ \t\n]$/.test(stripped))
          ? chunk.replace(/^[ \t]+/, '')
          : chunk
      justDropped = false
      for (let i = chunk.indexOf('\n'); i !== -1; i = chunk.indexOf('\n', i + 1)) {
        line += 1
      }
    }
    offset = nextOffset
  }
  if (seen.size === 0) {
    return { text, paths: [] }
  }
  const display = stripped
    .split('\n')
    .flatMap((entry, index) => {
      if (!touchedLines.has(index)) {
        return [entry]
      }
      const tidied = entry.replace(/\r$/, '').trim()
      const leftover = options.sentencePunctuation && /^[.,;:!?)\]]+$/.test(tidied)
      return tidied && !leftover ? [tidied] : []
    })
    .join('\n')
    .replace(EDGE_BLANK_LINES, '')
  return { text: display, paths: [...seen] }
}

/** Display text with every carded `@` attachment token dropped and surrounding whitespace tidied. */
export function stripNativeChatAttachmentTokens(text: string): string {
  return nativeChatAttachmentDisplay(text).text
}

/** Every file a message attaches, of any type: an `@` reference to an absolute file path, outside code. */
export function nativeChatAttachmentPaths(text: string): string[] {
  const parts = scanAttachmentParts(text)
  return parts ? [...new Set(parts.flatMap((part) => (part.path ? [part.path] : [])))] : []
}
