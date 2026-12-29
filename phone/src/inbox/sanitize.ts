/**
 * Card body allowlist for the phone side (docs/04 §7.4a). The computer already sanitizes before
 * storing a card; the phone runs the same rules again so a card that arrives through a newer or
 * buggy computer cannot reach the WebView with anything executable in it.
 *
 * Rules mirror computer `server/src/agent/sanitize.ts`: fixed tag set, `class` from a known list,
 * `style` limited to percentage height/width, elements that run or fetch (script, style, iframe,
 * object, embed, svg, …) removed with their content, everything else dropped as attributes or
 * tags. An allowlist that fails to validate degrades to the card title plus plain text instead of
 * shipping the original.
 */

export const MAX_CARD_HTML_BYTES = 16 * 1024;

/** Body classes of the six built-in templates (design/index.html `.tl .bars .hot .chips .q .ctx .mini .big`). */
export const CARD_HTML_CLASSES: readonly string[] = ['big', 'bars', 'chips', 'ctx', 'hot', 'mini', 'q', 'tl'];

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
const DROP_WITH_CONTENT: readonly string[] = [
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'noscript',
  'template',
  'title',
  'textarea',
  'select',
  'applet',
  'noembed',
  'noframes',
  'xmp',
];

/**
 * Raw-text elements: their content is not markup, so an unclosed one runs to the end of the body.
 * Void or normally-closed elements (embed, svg, object, …) must not: their stray open tag is
 * dropped on its own, never together with the rest of the card.
 */
const RAW_TEXT = new Set(['script', 'style', 'title', 'textarea', 'xmp', 'noembed', 'noframes']);

const ALLOWED_ATTRS = new Set(['class', 'style']);
const ALLOWED_STYLE_PROPS = new Set(['height', 'width']);
const CLASS_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const PERCENT = /^\d{1,3}(\.\d+)?%$/;
const MAX_PLAIN_TEXT = 300;

/** Patterns that must never appear inside a tag of the output. Checked before returning. */
const FORBIDDEN_IN_TAG = /(on[a-z]+\s*=)|(javascript\s*:)|(href\s*=)|(src\s*=)|(url\s*\()|(expression\s*\()/i;

export type DegradeReason = 'none' | 'too-large' | 'blocked';

export type SanitizeInput = {
  html: string;
  /** Shown when the body cannot be rendered as markup. */
  title?: string;
  /** Extra class names the card declares for a template of its own. */
  classes?: readonly string[];
};

export type SanitizeResult = {
  html: string;
  degraded: DegradeReason;
  removed: string[];
};

type Attr = {name: string; value: string};

function utf8Length(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

function escapeText(value: string): string {
  return value.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Text a degraded card shows: tags and script bodies gone, whitespace collapsed, capped. */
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

function noteRemoved(removed: string[], entry: string): void {
  if (!removed.includes(entry)) removed.push(entry);
}

/** Removes elements that run code or fetch resources, together with everything inside them. */
function stripDangerousElements(html: string, removed: string[]): string {
  let out = html.replace(/<!--[\s\S]*?-->/g, '');
  out = out.replace(/<[!?][^>]*>/g, '');

  for (const name of DROP_WITH_CONTENT) {
    const paired = new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?<\\/${name}\\s*>`, 'gi');
    out = out.replace(paired, () => {
      noteRemoved(removed, name);
      return '';
    });
    if (RAW_TEXT.has(name)) {
      const dangling = new RegExp(`<${name}\\b[^>]*>[\\s\\S]*$`, 'gi');
      out = out.replace(dangling, () => {
        noteRemoved(removed, name);
        return '';
      });
    }
    const stray = new RegExp(`<${name}\\b[^>]*>`, 'gi');
    out = out.replace(stray, () => {
      noteRemoved(removed, name);
      return '';
    });
  }
  return out;
}

/** Parses the attribute area of an opening tag; `null` means the tag is not well formed. */
function readAttributes(raw: string): {attrs: Attr[]; selfClosing: boolean} | null {
  const attrs: Attr[] = [];
  let i = 0;
  let selfClosing = false;

  while (i < raw.length) {
    while (i < raw.length && /\s/.test(raw[i]!)) i += 1;
    if (i >= raw.length) break;
    if (raw[i] === '/') {
      if (i + 1 >= raw.length) {
        selfClosing = true;
        break;
      }
      return null;
    }
    const nameMatch = /^[A-Za-z_:][A-Za-z0-9_:.-]*/.exec(raw.slice(i));
    if (nameMatch === null) return null;
    const name = nameMatch[0];
    i += name.length;
    while (i < raw.length && /\s/.test(raw[i]!)) i += 1;
    if (raw[i] !== '=') {
      attrs.push({name, value: ''});
      continue;
    }
    i += 1;
    while (i < raw.length && /\s/.test(raw[i]!)) i += 1;
    const quote = raw[i];
    if (quote === '"' || quote === "'") {
      const end = raw.indexOf(quote, i + 1);
      if (end === -1) return null;
      attrs.push({name, value: raw.slice(i + 1, end)});
      i = end + 1;
    } else {
      const valueMatch = /^[^\s/]*/.exec(raw.slice(i));
      const value = valueMatch === null ? '' : valueMatch[0];
      if (value === '') return null;
      attrs.push({name, value});
      i += value.length;
    }
  }
  return {attrs, selfClosing};
}

function filterClass(value: string, allowed: Set<string>, removed: string[]): string | undefined {
  const kept: string[] = [];
  for (const name of value.split(/\s+/)) {
    if (name === '') continue;
    if (allowed.has(name)) kept.push(name);
    else noteRemoved(removed, `class:${name}`);
  }
  return kept.length === 0 ? undefined : kept.join(' ');
}

function filterStyle(value: string, removed: string[]): string | undefined {
  const kept: string[] = [];
  for (const declaration of value.split(';')) {
    const trimmed = declaration.trim();
    if (trimmed === '') continue;
    const colon = trimmed.indexOf(':');
    if (colon === -1) {
      noteRemoved(removed, `style:${trimmed.slice(0, 32)}`);
      continue;
    }
    const prop = trimmed.slice(0, colon).trim().toLowerCase();
    const val = trimmed.slice(colon + 1).trim();
    if (ALLOWED_STYLE_PROPS.has(prop) && PERCENT.test(val)) kept.push(`${prop}:${val}`);
    else noteRemoved(removed, `style:${prop}`);
  }
  return kept.length === 0 ? undefined : kept.join(';');
}

function renderAttributes(tag: string, attrs: Attr[], allowed: Set<string>, removed: string[]): string {
  const out: string[] = [];
  for (const attr of attrs) {
    const name = attr.name.toLowerCase();
    if (!ALLOWED_ATTRS.has(name)) {
      noteRemoved(removed, `${name}@${tag}`);
      continue;
    }
    const value =
      name === 'class' ? filterClass(attr.value, allowed, removed) : filterStyle(attr.value, removed);
    if (value !== undefined) out.push(`${name}="${escapeAttr(value)}"`);
  }
  return out.length === 0 ? '' : ` ${out.join(' ')}`;
}

function allowedClasses(declared: readonly string[] | undefined): Set<string> {
  const allowed = new Set(CARD_HTML_CLASSES);
  for (const name of declared ?? []) if (CLASS_NAME.test(name)) allowed.add(name);
  return allowed;
}

/** Walks the markup and keeps only allowlisted tags and attributes. `null` means malformed input. */
function rebuild(html: string, allowed: Set<string>, removed: string[]): string | null {
  const out: string[] = [];
  let i = 0;

  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      out.push(escapeText(html.slice(i)));
      break;
    }
    if (lt > i) out.push(escapeText(html.slice(i, lt)));

    const rest = html.slice(lt);
    const closeMatch = /^<\/\s*([A-Za-z][A-Za-z0-9-]*)\s*>/.exec(rest);
    if (closeMatch !== null) {
      const name = closeMatch[1]!.toLowerCase();
      if (ALLOWED_TAGS.has(name)) out.push(`</${name}>`);
      else noteRemoved(removed, name);
      i = lt + closeMatch[0].length;
      continue;
    }

    const openMatch = /^<([A-Za-z][A-Za-z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/.exec(rest);
    if (openMatch !== null) {
      const name = openMatch[1]!.toLowerCase();
      const parsed = readAttributes(openMatch[2] ?? '');
      if (parsed === null) return null;
      if (!ALLOWED_TAGS.has(name)) {
        noteRemoved(removed, name);
      } else {
        const attrs = renderAttributes(name, parsed.attrs, allowed, removed);
        out.push(`<${name}${attrs}>`);
        if (parsed.selfClosing) out.push(`</${name}>`);
      }
      i = lt + openMatch[0].length;
      continue;
    }

    if (rest.startsWith('<!') || rest.startsWith('<?')) {
      const end = rest.indexOf('>');
      if (end === -1) return null;
      i = lt + end + 1;
      continue;
    }

    // A bare `<` in prose is text, not markup.
    out.push('&lt;');
    i = lt + 1;
  }
  return out.join('');
}

/** True when a tag in the rebuilt markup still carries a forbidden attribute pattern. */
function carriesForbiddenTag(html: string): boolean {
  const tags = html.match(/<[^>]*>/g) ?? [];
  return tags.some(tag => FORBIDDEN_IN_TAG.test(tag.slice(1, -1)));
}

/**
 * Returns the markup the phone may render, plus what was dropped. `degraded` is the reason the
 * card body was replaced by title + text, or `none` when it survived intact.
 */
export function sanitizeCardHtml(input: SanitizeInput): SanitizeResult {
  const title = input.title ?? '';

  if (utf8Length(input.html) > MAX_CARD_HTML_BYTES) {
    return {
      html: degradedHtml(title, plainText(input.html)),
      degraded: 'too-large',
      removed: ['too-large'],
    };
  }

  const removed: string[] = [];
  const stripped = stripDangerousElements(input.html, removed);
  const html = rebuild(stripped, allowedClasses(input.classes), removed);

  if (html === null || carriesForbiddenTag(html)) {
    if (html === null) noteRemoved(removed, 'parse-error');
    else noteRemoved(removed, 'forbidden-tag');
    return {html: degradedHtml(title, plainText(input.html)), degraded: 'blocked', removed};
  }

  if (utf8Length(html) > MAX_CARD_HTML_BYTES) {
    return {
      html: degradedHtml(title, plainText(html)),
      degraded: 'too-large',
      removed: [...removed, 'too-large'],
    };
  }

  return {html, degraded: 'none', removed};
}
