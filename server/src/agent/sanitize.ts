/**
 * Card body allowlist (docs/04 §7.4a). The Agent writes HTML, so everything that reaches the inbox
 * page goes through here first: fixed tag set, `class` from a known list, `style` as percentages on
 * height/width, no scripts, no external references. Anything unparsable degrades to title + text.
 */

export const MAX_CARD_HTML_BYTES = 16 * 1024;

/** Body classes of the six built-in templates (design/index.html `.tl .bars .hot .chips .q .ctx .mini .big`). */
export const CARD_HTML_CLASSES: readonly string[] = ['big', 'bars', 'chips', 'ctx', 'hot', 'mini', 'q', 'tl'];

/**
 * Class names the page shell owns (banner, card frame, feedback row, timeline lines, theme dots).
 * The model may not declare one in `classes`: a card body reusing `cover` or `card` would inherit
 * the shell's layout and the feedback controls' look.
 */
export const SHELL_CLASSES: readonly string[] = [
  'band',
  'band-bar',
  'band-sub',
  'band-title',
  'card',
  'chip',
  'cost',
  'cover',
  'day',
  'days',
  'empty',
  'ev',
  'fb',
  'filters',
  'gap',
  'gap-reason',
  'gap-time',
  'grid-cards',
  'hour',
  'line',
  'on',
  'pill',
  'play',
  'stars',
  'text',
  'theme',
  'themes',
  'time',
  'topnav',
  'when',
];

const ALLOWED_TAGS = new Set([
  'h4',
  'p',
  'blockquote',
  'ol',
  'li',
  'time',
  'div',
  'span',
  'small',
  'b',
  'strong',
  'em',
  'button',
]);

/** Elements removed with their content: keeping the body of a `<script>` would leak code as text. */
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'noscript', 'template', 'title', 'textarea', 'select', 'applet', 'noembed', 'noframes', 'xmp']);
/** Raw-text elements: their content is not markup, so the scan runs to the closing tag verbatim. */
const RAW_TEXT = new Set(['script', 'style', 'title', 'textarea', 'xmp', 'noembed', 'noframes']);

/** HTML's implied end tags: an open `<li>` is closed by the next `<li>`, an open `<p>` by a new block. */
const AUTO_CLOSE: Record<string, string> = {
  li: 'li',
  p: 'p',
  h4: 'p',
  blockquote: 'p',
  div: 'p',
  small: 'p',
  time: 'p',
};

const ALLOWED_ATTRS = new Set(['class', 'style']);
const ALLOWED_STYLE_PROPS = new Set(['height', 'width']);
const CLASS_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const PERCENT = /^\d{1,3}(\.\d+)?%$/;
const MAX_PLAIN_TEXT = 300;

export type DegradeReason = 'none' | 'parse-error' | 'too-large';

export type SanitizeResult = {
  html: string;
  degraded: DegradeReason;
  removed: string[];
};

export type SanitizeInput = {
  html: string;
  title: string;
  /** Class names the Agent declared for a template of its own (docs/04 §7.4). */
  classes?: readonly string[];
};

type Attr = { name: string; value: string };

type Token =
  | { kind: 'text'; raw: string }
  | { kind: 'open'; name: string; attrs: Attr[]; selfClosing: boolean }
  | { kind: 'close'; name: string };

/** A tag that cannot be parsed as markup. Never caught further up: it turns into a degraded card. */
class ParseError extends Error {}

function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Text the degraded card shows: tags and script bodies gone, whitespace collapsed, capped. */
export function plainText(html: string): string {
  return html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(script|style)\b[^>]*>[\s\S]*$/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?[A-Za-z][^>]*>?/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_PLAIN_TEXT);
}

function degradedHtml(title: string, text: string): string {
  return `<h4>${escapeText(title)}</h4><p>${escapeText(text)}</p>`;
}

/** Skips the body of a drop-with-content element. Throws when the element never closes. */
function skipElement(html: string, from: number, name: string): number {
  if (RAW_TEXT.has(name)) {
    const close = new RegExp(`</${name}\\s*>`, 'i').exec(html.slice(from));
    if (close === null) throw new ParseError(`unterminated ${name}`);
    return from + close.index + close[0].length;
  }
  const tag = new RegExp(`<(/?)${name}\\b[^>]*>`, 'gi');
  tag.lastIndex = from;
  let depth = 1;
  for (let match = tag.exec(html); match !== null; match = tag.exec(html)) {
    const closing = match[1] === '/';
    const selfClosing = /\/\s*>$/.test(match[0]);
    if (selfClosing) continue;
    depth += closing ? -1 : 1;
    if (depth === 0) return match.index + match[0].length;
  }
  throw new ParseError(`unterminated ${name}`);
}

function readAttributes(html: string, from: number): { attrs: Attr[]; selfClosing: boolean; next: number } {
  const attrs: Attr[] = [];
  let i = from;

  for (;;) {
    while (i < html.length && /\s/.test(html[i]!)) i += 1;
    if (i >= html.length) throw new ParseError('tag never closes');
    const char = html[i]!;
    if (char === '>') return { attrs, selfClosing: false, next: i + 1 };
    if (char === '/') {
      if (html[i + 1] === '>') return { attrs, selfClosing: true, next: i + 2 };
      throw new ParseError('stray slash in tag');
    }

    const nameMatch = /^[A-Za-z_:][A-Za-z0-9_:.-]*/.exec(html.slice(i));
    if (nameMatch === null) throw new ParseError('bad attribute name');
    const name = nameMatch[0];
    i += name.length;

    while (i < html.length && /\s/.test(html[i]!)) i += 1;
    if (html[i] !== '=') {
      attrs.push({ name, value: '' });
      continue;
    }
    i += 1;
    while (i < html.length && /\s/.test(html[i]!)) i += 1;
    const quote = html[i];
    if (quote === '"' || quote === "'") {
      const end = html.indexOf(quote, i + 1);
      if (end === -1) throw new ParseError('unterminated attribute');
      attrs.push({ name, value: html.slice(i + 1, end) });
      i = end + 1;
    } else {
      const valueMatch = /^[^\s>]*/.exec(html.slice(i));
      const value = valueMatch === null ? '' : valueMatch[0];
      if (value === '') throw new ParseError('empty unquoted attribute');
      attrs.push({ name, value });
      i += value.length;
    }
  }
}

/** Scans markup into text/open/close tokens; drop-with-content elements disappear here entirely. */
function tokenize(html: string, removed: string[]): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      tokens.push({ kind: 'text', raw: html.slice(i) });
      break;
    }
    if (lt > i) tokens.push({ kind: 'text', raw: html.slice(i, lt) });
    i = lt;

    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4);
      if (end === -1) throw new ParseError('unterminated comment');
      i = end + 3;
      continue;
    }
    if (html.startsWith('<!', i) || html.startsWith('<?', i)) {
      const end = html.indexOf('>', i);
      if (end === -1) throw new ParseError('unterminated declaration');
      i = end + 1;
      continue;
    }
    if (html[i + 1] === '/') {
      const closeMatch = /^<\/\s*([A-Za-z][A-Za-z0-9-]*)\s*>/.exec(html.slice(i));
      if (closeMatch === null) throw new ParseError('bad closing tag');
      tokens.push({ kind: 'close', name: closeMatch[1]!.toLowerCase() });
      i += closeMatch[0].length;
      continue;
    }

    const openMatch = /^<([A-Za-z][A-Za-z0-9-]*)/.exec(html.slice(i));
    if (openMatch === null) {
      // A bare `<` in prose is text, not markup.
      tokens.push({ kind: 'text', raw: '<' });
      i += 1;
      continue;
    }
    const name = openMatch[1]!.toLowerCase();
    const { attrs, selfClosing, next } = readAttributes(html, i + openMatch[0].length);
    i = next;

    if (DROP_WITH_CONTENT.has(name)) {
      if (!selfClosing) i = skipElement(html, i, name);
      if (!removed.includes(name)) removed.push(name);
      continue;
    }
    tokens.push({ kind: 'open', name, attrs, selfClosing });
  }

  return tokens;
}

function allowedClasses(declared: readonly string[] | undefined): Set<string> {
  const allowed = new Set(CARD_HTML_CLASSES);
  for (const name of declared ?? []) {
    if (CLASS_NAME.test(name) && !SHELL_CLASSES.includes(name)) allowed.add(name);
  }
  return allowed;
}

/** Rebuilds a `class` value from allowlisted names only, or undefined when nothing survives. */
function filterClass(value: string, allowed: Set<string>, removed: string[]): string | undefined {
  const kept: string[] = [];
  for (const name of value.split(/\s+/)) {
    if (name === '') continue;
    if (!allowed.has(name)) removed.push(`class:${name}`);
    else if (!kept.includes(name)) kept.push(name);
  }
  return kept.length === 0 ? undefined : kept.join(' ');
}

/** Rebuilds a `style` value from percentage height/width only, or undefined when nothing survives. */
function filterStyle(value: string, removed: string[]): string | undefined {
  const kept: string[] = [];
  for (const declaration of value.split(';')) {
    const trimmed = declaration.trim();
    if (trimmed === '') continue;
    const colon = trimmed.indexOf(':');
    if (colon === -1) {
      removed.push(`style:${trimmed.slice(0, 32)}`);
      continue;
    }
    const prop = trimmed.slice(0, colon).trim().toLowerCase();
    const val = trimmed.slice(colon + 1).trim();
    if (ALLOWED_STYLE_PROPS.has(prop) && PERCENT.test(val)) kept.push(`${prop}:${val}`);
    else removed.push(`style:${prop}`);
  }
  return kept.length === 0 ? undefined : kept.join(';');
}

function renderAttributes(tag: string, attrs: Attr[], allowed: Set<string>, removed: string[]): string {
  // html has one attribute per name — a browser keeps the first and drops the rest — so repeated
  // `style` (or `class`) attributes are merged, never emitted twice.
  const values = new Map<string, string[]>();
  for (const attr of attrs) {
    const name = attr.name.toLowerCase();
    if (!ALLOWED_ATTRS.has(name)) {
      removed.push(`${name}@${tag}`);
      continue;
    }
    const seen = values.get(name);
    if (seen === undefined) values.set(name, [attr.value]);
    else seen.push(attr.value);
  }

  const out: string[] = [];
  for (const [name, parts] of values) {
    const value =
      name === 'class' ? filterClass(parts.join(' '), allowed, removed) : filterStyle(parts.join(';'), removed);
    if (value !== undefined) out.push(`${name}="${escapeAttr(value)}"`);
  }
  return out.length === 0 ? '' : ` ${out.join(' ')}`;
}

function noteRemoved(removed: string[], entry: string): void {
  if (!removed.includes(entry)) removed.push(entry);
}

/**
 * Returns the html the inbox page may render plus what was dropped. `degraded` is the reason the
 * Agent html was replaced by the title + text fallback, or `none` when it survived intact.
 */
export function sanitizeCardHtml(input: SanitizeInput): SanitizeResult {
  if (Buffer.byteLength(input.html) > MAX_CARD_HTML_BYTES) {
    return {
      html: degradedHtml(input.title, plainText(input.html)),
      degraded: 'too-large',
      removed: ['too-large'],
    };
  }

  const removed: string[] = [];
  let tokens: Token[];
  try {
    tokens = tokenize(input.html, removed);
  } catch (error) {
    if (!(error instanceof ParseError)) throw error;
    return {
      html: degradedHtml(input.title, plainText(input.html)),
      degraded: 'parse-error',
      removed: [...removed, error.message],
    };
  }

  const allowed = allowedClasses(input.classes);
  const stack: string[] = [];
  const out: string[] = [];

  const closeOne = (): void => {
    const name = stack.pop()!;
    if (ALLOWED_TAGS.has(name)) out.push(`</${name}>`);
  };

  try {
    for (const token of tokens) {
      if (token.kind === 'text') {
        out.push(escapeText(token.raw));
        continue;
      }
      if (token.kind === 'open') {
        const implied = AUTO_CLOSE[token.name];
        while (implied !== undefined && stack.length > 0 && stack[stack.length - 1] === implied) closeOne();

        if (!ALLOWED_TAGS.has(token.name)) {
          noteRemoved(removed, token.name);
          if (token.selfClosing) continue;
          stack.push(token.name);
          continue;
        }
        const attrs = renderAttributes(token.name, token.attrs, allowed, removed);
        out.push(`<${token.name}${attrs}>`);
        if (token.selfClosing) {
          out.push(`</${token.name}>`);
          continue;
        }
        stack.push(token.name);
        continue;
      }

      const at = stack.lastIndexOf(token.name);
      if (at === -1) throw new ParseError(`unexpected </${token.name}>`);
      while (stack.length > at) closeOne();
    }
  } catch (error) {
    if (!(error instanceof ParseError)) throw error;
    return {
      html: degradedHtml(input.title, plainText(input.html)),
      degraded: 'parse-error',
      removed: [...removed, error.message],
    };
  }

  while (stack.length > 0) closeOne();

  const html = out.join('');
  if (Buffer.byteLength(html) > MAX_CARD_HTML_BYTES) {
    return {
      html: degradedHtml(input.title, plainText(html)),
      degraded: 'too-large',
      removed: [...removed, 'too-large'],
    };
  }
  return { html, degraded: 'none', removed };
}
