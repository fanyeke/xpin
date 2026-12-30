import { describe, expect, it } from 'vitest';
import { CARD_HTML_CLASSES, MAX_CARD_HTML_BYTES, sanitizeCardHtml } from '../src/agent/sanitize.ts';

const clean = (html: string, extra: { classes?: string[]; title?: string } = {}): string =>
  sanitizeCardHtml({ html, title: extra.title ?? '标题', ...(extra.classes === undefined ? {} : { classes: extra.classes }) }).html;

describe('card html allowlist (docs/04 §7.4a)', () => {
  it('passes a well-formed card body through unchanged', () => {
    const html =
      '<h4>上午写文档，下午卡在一个 bug</h4><ol class="tl"><li><time>09:40</time><span><b>开始录音</b>，上午安静，写了两个小时文档</span></li><li><time>14:02</time><span>和同事过接口文档，答应周三前给</span></li></ol>';
    const result = sanitizeCardHtml({ html, title: '一天' });
    expect(result).toEqual({ html, degraded: 'none', removed: [] });
  });

  it('keeps every whitelisted tag, including blockquote, small, em, strong, div, button', () => {
    const html =
      '<h4>t</h4><p class="q">q</p><blockquote class="big">引用</blockquote><div class="chips"><span>想了想，是</span><strong>是</strong><em>吧</em></div><small>注</small><button class="mini">加到日历</button>';
    expect(clean(html)).toBe(html);
  });

  it('removes a script element together with its body', () => {
    const result = sanitizeCardHtml({ html: '<p>前</p><script>alert("xss")</script><p>后</p>', title: 't' });
    expect(result.html).toBe('<p>前</p><p>后</p>');
    expect(result.degraded).toBe('none');
    expect(result.removed).toContain('script');
  });

  it('removes a script element whose body contains angle brackets and closing-tag lookalikes', () => {
    const result = sanitizeCardHtml({ html: '<p>前</p><script>if (a<b) { document.write("</scr"+"ipt>") }</script>', title: 't' });
    expect(result.html).not.toContain('document.write');
    expect(result.html).toBe('<p>前</p>');
  });

  it('strips event-handler attributes but keeps the element', () => {
    const result = sanitizeCardHtml({ html: '<div class="ctx" onclick="alert(1)" onmouseover="x()">文字</div>', title: 't' });
    expect(result.html).toBe('<div class="ctx">文字</div>');
    expect(result.removed.join(' ')).toContain('onclick');
  });

  it('drops an img element entirely, including its onerror payload', () => {
    const result = sanitizeCardHtml({ html: '<p>看</p><img src="x" onerror="alert(1)">', title: 't' });
    expect(result.html).toBe('<p>看</p>');
    expect(result.html).not.toContain('onerror');
  });

  it('drops links and images to external resources, keeping the link text', () => {
    const html = '<p>见<a href="https://evil.example/x">这份文档</a>和<a href="javascript:alert(1)">这个</a></p><img src="https://evil.example/p.png">';
    expect(clean(html)).toBe('<p>见这份文档和这个</p>');
  });

  it('drops iframe, link, style and form elements', () => {
    const html =
      '<p>a</p><iframe src="https://evil.example"></iframe><link rel="stylesheet" href="https://evil.example/a.css"><style>p{color:red}</style><form><input value="x"><b>b</b></form>';
    const result = sanitizeCardHtml({ html, title: 't' });
    expect(result.html).toBe('<p>a</p><b>b</b>');
    expect(result.degraded).toBe('none');
  });

  it('keeps only allowlisted class names, dropping unknown ones', () => {
    const result = sanitizeCardHtml({ html: '<div class="tl evil-card tl2">x</div>', title: 't' });
    expect(result.html).toBe('<div class="tl">x</div>');
    expect(result.removed.join(' ')).toContain('evil-card');
  });

  it('drops the class attribute when no allowlisted class remains', () => {
    expect(clean('<div class="evil">x</div>')).toBe('<div>x</div>');
  });

  it('accepts the extra class names a new template declares', () => {
    const result = sanitizeCardHtml({
      html: '<div class="meeting-grid tl">x</div>',
      title: 't',
      classes: ['meeting-grid'],
    });
    expect(result.html).toBe('<div class="meeting-grid tl">x</div>');
    expect(result.removed).toEqual([]);
  });

  it('rejects a declared class name that is not a plain identifier', () => {
    const result = sanitizeCardHtml({ html: '<div class="x" onclick="1">y</div>', title: 't', classes: ['"></div><script>alert(1)</script>'] });
    expect(result.html).toBe('<div>y</div>');
  });

  it('keeps style declarations that are percentages on height and width only', () => {
    const result = sanitizeCardHtml({
      html: '<div class="bars"><span style="height:80%"></span><span class="hot" style="height:22%"></span></div>',
      title: 't',
    });
    expect(result.html).toBe('<div class="bars"><span style="height:80%"></span><span class="hot" style="height:22%"></span></div>');
  });

  it('drops tags outside the whitelist even where the design CSS uses them', () => {
    // design/index.html draws the bars with <i>; the card allowlist is the docs/04 §7.4a tag set,
    // so bars are built from <span> and styled by the page instead.
    expect(clean('<div class="bars"><i style="height:80%"></i><span style="height:60%"></span></div>')).toBe(
      '<div class="bars"><span style="height:60%"></span></div>',
    );
  });

  it('drops every other style declaration, including javascript urls and expressions', () => {
    const result = sanitizeCardHtml({
      html: '<p style="width:50%;background:url(javascript:alert(1));color:red;height:expression(alert(1))">x</p>',
      title: 't',
    });
    expect(result.html).toBe('<p style="width:50%">x</p>');
  });

  it('drops a style attribute when no declaration survives', () => {
    expect(clean('<p style="position:fixed;top:0">x</p>')).toBe('<p>x</p>');
  });

  it('rejects a percentage that carries a unit suffix or extra function', () => {
    expect(clean('<span style="height:calc(100% + 2px)"></span>')).toBe('<span></span>');
    expect(clean('<span style="height:100vh"></span>')).toBe('<span></span>');
  });

  it('escapes a loose angle bracket in text instead of treating it as a tag', () => {
    expect(clean('<p>1 < 2 且 3 > 2</p>')).toBe('<p>1 &lt; 2 且 3 &gt; 2</p>');
  });

  it('escapes an ampersand in text so the page shows the characters the model wrote', () => {
    expect(clean('<p>a & b</p>')).toBe('<p>a &amp; b</p>');
    // An entity in the model's text is text, not markup: the reader must see what was written.
    expect(clean('<p>&lt;script&gt; 不是标签</p>')).toBe('<p>&amp;lt;script&amp;gt; 不是标签</p>');
  });

  it('drops comments and doctypes', () => {
    expect(clean('<!doctype html><!-- 注释 --><p>x</p>')).toBe('<p>x</p>');
  });

  it('implicitly closes a tag when the parent closes', () => {
    expect(clean('<ol class="tl"><li>a<li>b</ol>')).toBe('<ol class="tl"><li>a</li><li>b</li></ol>');
  });

  it('degrades to title and plain text when a tag is malformed', () => {
    const result = sanitizeCardHtml({ html: '<div class="tl" <p>坏了</p>', title: '卡片标题' });
    expect(result.degraded).toBe('parse-error');
    expect(result.html).toBe('<h4>卡片标题</h4><p>坏了</p>');
  });

  it('degrades when a closing tag has no matching open tag', () => {
    const result = sanitizeCardHtml({ html: '<p>a</p></div>', title: '卡片标题' });
    expect(result.degraded).toBe('parse-error');
    expect(result.html).toBe('<h4>卡片标题</h4><p>a</p>');
  });

  it('degrades when a script or raw text element is left unterminated', () => {
    const result = sanitizeCardHtml({ html: '<p>a</p><script>alert(1)', title: '卡片标题' });
    expect(result.degraded).toBe('parse-error');
    expect(result.html).toBe('<h4>卡片标题</h4><p>a</p>');
  });

  it('degrades when an unterminated comment swallows the rest', () => {
    const result = sanitizeCardHtml({ html: '<p>a</p><!-- 没关掉', title: '卡片标题' });
    expect(result.degraded).toBe('parse-error');
    expect(result.html).toContain('<h4>卡片标题</h4>');
  });

  it('truncates and degrades html above 16 KB', () => {
    const body = `<p>${'长'.repeat(6000)}</p>`;
    expect(Buffer.byteLength(body)).toBeGreaterThan(MAX_CARD_HTML_BYTES);
    const result = sanitizeCardHtml({ html: body, title: '太长了' });
    expect(result.degraded).toBe('too-large');
    expect(result.html.startsWith('<h4>太长了</h4><p>')).toBe(true);
    expect(Buffer.byteLength(result.html)).toBeLessThanOrEqual(MAX_CARD_HTML_BYTES);
  });

  it('escapes the title and the plain text it degrades to', () => {
    const result = sanitizeCardHtml({ html: '<div <p>', title: 'a<b>c' });
    expect(result.degraded).toBe('parse-error');
    expect(result.html).toBe('<h4>a&lt;b&gt;c</h4><p></p>');
  });

  it('merges repeated style and class attributes instead of emitting the attribute twice', () => {
    const styles = sanitizeCardHtml({ html: '<p style="height:10%" style="width:20%">x</p>', title: 't' });
    expect(styles.html).toBe('<p style="height:10%;width:20%">x</p>');

    const classes = sanitizeCardHtml({ html: '<div class="tl" class="chips tl">x</div>', title: 't' });
    expect(classes.html).toBe('<div class="tl chips">x</div>');
  });

  it('refuses a declared class name the page shell owns', () => {
    const result = sanitizeCardHtml({
      html: '<div class="cover play tl">x</div>',
      title: 't',
      classes: ['cover', 'play', 'meeting-grid'],
    });
    expect(result.html).toBe('<div class="tl">x</div>');
    expect(result.removed.join(' ')).toContain('class:cover');
  });

  it('reports the six template class names it allowlists', () => {
    expect([...CARD_HTML_CLASSES].sort()).toEqual(['bars', 'big', 'chips', 'ctx', 'hot', 'mini', 'q', 'tl']);
  });
});

describe('mXSS vectors (the browser re-parses what we let through)', () => {
  /** Nothing in the output may be a tag a browser could execute or a handler it could call. */
  const unsafe = /<script|<style|<svg|<math|<img|<iframe|\bon[a-z]+\s*=|javascript:/i;

  const vectors: Array<{ name: string; html: string }> = [
    { name: 'math/mtext/mglyph nesting around a comment and an img', html: '<math><mtext><table><mglyph><style><!--</style><img src onerror=alert(1)>' },
    { name: 'self-closed script close tag', html: '<p>a</p></script/>' },
    { name: 'script close tag with a stray attribute', html: '<p>a</p></script x>' },
    { name: 'comment opened and closed in one token', html: '<p>a</p><!-->' },
    { name: 'svg with an onload handler', html: '<p>a</p><svg onload=alert(1)><circle/></svg>' },
    { name: 'svg that never closes', html: '<p>a</p><svg onload=alert(1)>' },
    { name: 'self-closed p followed by a close tag', html: '<p/>x</p>' },
    { name: 'self-closed div with a class followed by a close tag', html: '<div class="tl"/>a</div>' },
    { name: 'script tag split by another script tag', html: '<scr<script>ipt>alert(1)</script>' },
    { name: 'attribute value with a newline in it', html: '<div class="tl\nevil" style="height:80%\n">x</div>' },
    { name: 'attribute split from its value by a newline', html: '<div class="tl"\nonclick="alert(1)">x</div>' },
    { name: 'unquoted attribute value cut by a newline', html: '<div class=a\nonclick=alert(1)>x</div>' },
  ];

  for (const vector of vectors) {
    it(`never lets "${vector.name}" through as markup`, () => {
      const result = sanitizeCardHtml({ html: vector.html, title: '标题' });
      expect(result.html).not.toMatch(unsafe);
      expect(result.removed.length > 0 || result.degraded !== 'none').toBe(true);
    });
  }

  it('degrades the mXSS nesting instead of guessing at the unclosed math element', () => {
    const result = sanitizeCardHtml({ html: '<math><mtext><table><mglyph><style><!--</style><img src onerror=alert(1)>', title: '标题' });
    expect(result.degraded).toBe('parse-error');
    expect(result.html).toBe('<h4>标题</h4><p></p>');
  });

  it('degrades both malformed script close tags', () => {
    for (const html of ['<p>a</p></script/>', '<p>a</p></script x>']) {
      const result = sanitizeCardHtml({ html, title: '标题' });
      expect(result.degraded, html).toBe('parse-error');
      expect(result.html, html).toBe('<h4>标题</h4><p>a</p>');
    }
  });

  it('degrades a comment that closes in the same token and escapes the leftover as text', () => {
    const result = sanitizeCardHtml({ html: '<p>a</p><!-->', title: '标题' });
    expect(result.degraded).toBe('parse-error');
    // `<!-->` never opens a comment for us: the fragment stays in the text, escaped.
    expect(result.html).toBe('<h4>标题</h4><p>a &lt;!--&gt;</p>');
    expect(result.html).not.toContain('<!--');
  });

  it('removes a closed svg with its handler and degrades an svg that never closes', () => {
    const closed = sanitizeCardHtml({ html: '<p>a</p><svg onload=alert(1)><circle/></svg>', title: '标题' });
    expect(closed).toMatchObject({ html: '<p>a</p>', degraded: 'none' });
    expect(closed.removed).toContain('svg');

    const open = sanitizeCardHtml({ html: '<p>a</p><svg onload=alert(1)>', title: '标题' });
    expect(open.degraded).toBe('parse-error');
    expect(open.html).toBe('<h4>标题</h4><p>a</p>');
  });

  it('degrades a self-closed element that is closed again', () => {
    expect(sanitizeCardHtml({ html: '<p/>x</p>', title: '标题' })).toMatchObject({ degraded: 'parse-error', html: '<h4>标题</h4><p>x</p>' });
    expect(sanitizeCardHtml({ html: '<div class="tl"/>a</div>', title: '标题' })).toMatchObject({
      degraded: 'parse-error',
      html: '<h4>标题</h4><p>a</p>',
    });
  });

  it('degrades a script tag split in two by another script tag', () => {
    const result = sanitizeCardHtml({ html: '<scr<script>ipt>alert(1)</script>', title: '标题' });
    expect(result.degraded).toBe('parse-error');
    expect(result.html).toBe('<h4>标题</h4><p></p>');
  });

  it('reads a newline inside an attribute value as part of the value and drops what it hides', () => {
    const value = sanitizeCardHtml({ html: '<div class="tl\nevil" style="height:80%\n">x</div>', title: '标题' });
    expect(value).toMatchObject({ html: '<div class="tl" style="height:80%">x</div>', degraded: 'none' });
    expect(value.removed.join(' ')).toContain('class:evil');

    const split = sanitizeCardHtml({ html: '<div class="tl"\nonclick="alert(1)">x</div>', title: '标题' });
    expect(split).toMatchObject({ html: '<div class="tl">x</div>', degraded: 'none' });
    expect(split.removed.join(' ')).toContain('onclick');

    const unquoted = sanitizeCardHtml({ html: '<div class=a\nonclick=alert(1)>x</div>', title: '标题' });
    expect(unquoted.html).toBe('<div>x</div>');
    expect(unquoted.removed.join(' ')).toContain('onclick');
  });
});
