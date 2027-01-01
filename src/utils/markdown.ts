/**
 * Minimal Markdown parser for GitHub release notes (headings, lists, quotes, code blocks,
 * bold, italics, inline code, links). Returns a data tree that the `MarkdownText` component
 * renders as React elements, so raw HTML from the notes never reaches the DOM.
 */

export type InlineNode =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'bold'; children: InlineNode[] }
  | { type: 'italic'; children: InlineNode[] }
  | { type: 'strike'; children: InlineNode[] }
  | { type: 'link'; href: string; children: InlineNode[] };

export type BlockNode =
  | { type: 'heading'; level: number; children: InlineNode[] }
  | { type: 'paragraph'; children: InlineNode[] }
  | { type: 'list'; ordered: boolean; items: { indent: number; children: InlineNode[] }[] }
  | { type: 'quote'; children: InlineNode[] }
  | { type: 'code'; text: string }
  | { type: 'rule' };

const INLINE =
  /`([^`\n]+)`|\*\*([^*\n]+?)\*\*|~~([^~\n]+?)~~|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*([^*\s][^*\n]*?)\*|(https?:\/\/[^\s<>)]+[^\s<>).,;:!?])/g;

export function parseInline(source: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  let last = 0;
  for (const match of source.matchAll(INLINE)) {
    if (match.index > last) nodes.push({ type: 'text', text: source.slice(last, match.index) });
    // Only the group of the alternative that matched is set.
    const groups: (string | undefined)[] = match;
    const [, code, bold, strike, linkText, linkHref, italic, bare] = groups;
    if (code) nodes.push({ type: 'code', text: code });
    else if (bold) nodes.push({ type: 'bold', children: parseInline(bold) });
    else if (strike) nodes.push({ type: 'strike', children: parseInline(strike) });
    else if (linkHref && linkText) nodes.push({ type: 'link', href: linkHref, children: parseInline(linkText) });
    else if (italic) nodes.push({ type: 'italic', children: parseInline(italic) });
    else if (bare) nodes.push({ type: 'link', href: bare, children: [{ type: 'text', text: bare }] });
    last = match.index + match[0].length;
  }
  if (last < source.length) nodes.push({ type: 'text', text: source.slice(last) });
  return nodes;
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*$/;
const RULE = /^([-*_])(\s*\1){2,}$/;
const HTML_COMMENT = /^<!--.*-->$/;

export function parseMarkdown(source: string): BlockNode[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: BlockNode[] = [];
  let paragraph: string[] = [];
  const flushParagraph = () => {
    if (paragraph.length > 0) blocks.push({ type: 'paragraph', children: parseInline(paragraph.join(' ')) });
    paragraph = [];
  };
  const pushBlock = (block: BlockNode) => {
    flushParagraph();
    blocks.push(block);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    const heading = HEADING.exec(trimmed);
    const listItem = LIST_ITEM.exec(line);

    if (trimmed.startsWith('```')) {
      const code: string[] = [];
      while (++i < lines.length && !lines[i].trim().startsWith('```')) code.push(lines[i]);
      pushBlock({ type: 'code', text: code.join('\n') });
    } else if (trimmed === '') {
      flushParagraph();
    } else if (heading) {
      pushBlock({ type: 'heading', level: heading[1].length, children: parseInline(heading[2]) });
    } else if (RULE.test(trimmed)) {
      pushBlock({ type: 'rule' });
    } else if (trimmed.startsWith('>')) {
      pushBlock({ type: 'quote', children: parseInline(trimmed.replace(/^>\s?/, '')) });
    } else if (listItem) {
      flushParagraph();
      const [, space, marker, text] = listItem;
      const ordered = /\d/.test(marker);
      const item = { indent: Math.floor(space.replace(/\t/g, '  ').length / 2), children: parseInline(text) };
      const previous = blocks.at(-1);
      if (previous?.type === 'list' && previous.ordered === ordered) previous.items.push(item);
      else blocks.push({ type: 'list', ordered, items: [item] });
    } else if (!HTML_COMMENT.test(trimmed)) {
      // Comments in the notes must not be visible.
      paragraph.push(trimmed);
    }
  }
  flushParagraph();
  return blocks;
}
