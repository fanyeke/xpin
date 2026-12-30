import {sanitizeCardHtml} from '../../src/inbox/sanitize';

/**
 * Cases follow the desktop allowlist (server/src/agent/sanitize.ts): same tag set, same class
 * list, `style` limited to percentage height/width, no scripts, no external references.
 */
describe('手机侧卡片 HTML 白名单', () => {
  test('六种模板里的合法写法原样通过', () => {
    const html =
      '<h4>和同事过接口文档</h4><blockquote>“文档我周三前给你。”</blockquote>' +
      '<p class="ctx">对方问了分页参数</p><ol class="tl"><li><time>09:40</time>' +
      '<span><b>开始录音</b>，上午安静</span></li></ol>' +
      '<div class="bars"><span style="height:80%"></span><span class="hot" style="height:20%"></span></div>' +
      '<p class="q">这个 bug，明天要不要找人一起看？</p><div class="chips"><span>想了下，是</span></div>' +
      '<button class="mini">加到日历</button><blockquote class="big">“算了，明天再说。”</blockquote>';

    const result = sanitizeCardHtml({html});

    expect(result.degraded).toBe('none');
    expect(result.removed).toEqual([]);
    expect(result.html).toBe(html);
  });

  test('script 连同里面的代码一起删掉', () => {
    const result = sanitizeCardHtml({
      html: '<p>正文</p><script>alert(document.cookie)</script>',
    });

    expect(result.html).toBe('<p>正文</p>');
    expect(result.html).not.toContain('alert');
    expect(result.removed).toContain('script');
  });

  test('大小写混写与带属性的 script 一样删掉', () => {
    const result = sanitizeCardHtml({
      html: '<ScRiPt type="text/javascript" src="http://evil.test/x.js"></ScRiPt ><p>ok</p>',
    });

    expect(result.html).toBe('<p>ok</p>');
    expect(result.html.toLowerCase()).not.toContain('script');
  });

  test('没有闭合的 script 把后面全部吞掉，不留代码', () => {
    const result = sanitizeCardHtml({html: '<p>前</p><script>alert(1)'});

    expect(result.html).toBe('<p>前</p>');
  });

  test('标签里的 on* 事件属性被去掉', () => {
    const result = sanitizeCardHtml({
      html: '<p onclick="steal()" class="ctx">文字</p><button class="mini" onTouchStart="x()">动作</button>',
    });

    expect(result.html).toBe('<p class="ctx">文字</p><button class="mini">动作</button>');
    expect(result.removed).toContain('onclick@p');
    expect(result.removed).toContain('ontouchstart@button');
  });

  test('javascript: 链接不留地址也不留标签', () => {
    const result = sanitizeCardHtml({
      html: '<a href="javascript:alert(1)">点我</a>',
    });

    expect(result.html).toBe('点我');
    expect(result.html).not.toContain('javascript:');
    expect(result.html).not.toContain('href');
  });

  test('外链资源整段移除（img、iframe、object、embed、svg、style）', () => {
    const result = sanitizeCardHtml({
      html:
        '<p>正文</p><img src="http://evil.test/p.png"><iframe src="http://evil.test"></iframe>' +
        '<object data="x"></object><embed src="x"><svg><circle r="1"/></svg>' +
        '<style>body{background:url(http://evil.test)}</style><noscript>n</noscript>',
    });

    expect(result.html).toBe('<p>正文</p>');
    for (const name of ['img', 'iframe', 'object', 'embed', 'svg', 'style', 'noscript']) {
      expect(result.removed).toContain(name);
    }
    expect(result.html).not.toContain('evil.test');
  });

  test('不在白名单的 class 被剔除，合法的留下', () => {
    const result = sanitizeCardHtml({
      html: '<div class="bars overlay">x</div><p class="ctx">y</p>',
    });

    expect(result.html).toBe('<div class="bars">x</div><p class="ctx">y</p>');
    expect(result.removed).toContain('class:overlay');
  });

  test('style 只留 height 与 width 的百分比', () => {
    const result = sanitizeCardHtml({
      html:
        '<span style="height:80%;color:red;background:url(http://evil.test/x)">a</span>' +
        '<span style="width:120px">b</span><span style="height:20%">c</span>',
    });

    expect(result.html).toBe('<span style="height:80%">a</span><span>b</span><span style="height:20%">c</span>');
    expect(result.removed).toContain('style:color');
    expect(result.removed).toContain('style:background');
  });

  test('style 里的 expression 与 url 不会溜出去', () => {
    const result = sanitizeCardHtml({
      html: '<span style="width:expression(alert(1))">a</span><span style="height:10%;background:url(javascript:x)">b</span>',
    });

    expect(result.html).toBe('<span>a</span><span style="height:10%">b</span>');
  });

  test('未知标签被剥掉但正文保留', () => {
    const result = sanitizeCardHtml({
      html: '<section>前面<font color="red">中间</font>后面</section>',
    });

    expect(result.html).toBe('前面中间后面');
    expect(result.removed).toContain('section');
    expect(result.removed).toContain('font');
  });

  test('正文里的裸尖括号转义，不再变成标签', () => {
    const result = sanitizeCardHtml({html: '<p>a < b 且 a &lt; c</p>'});

    expect(result.html).toBe('<p>a &lt; b 且 a &lt; c</p>');
  });

  test('超过 16 KB 的 HTML 降级成标题加纯文本', () => {
    const result = sanitizeCardHtml({
      html: `<p>${'很长'.repeat(9000)}</p>`,
      title: '今天的一天',
    });

    expect(result.degraded).toBe('too-large');
    expect(result.html.startsWith('<h4>今天的一天</h4><p>')).toBe(true);
    expect(result.html).not.toContain('<p><p>');
  });

  test('Agent 用 classes 声明的类名可以放行，非法类名依旧拦下', () => {
    const result = sanitizeCardHtml({
      html: '<div class="moodring bad name">x</div>',
      classes: ['moodring', '9bad'],
    });

    expect(result.html).toBe('<div class="moodring">x</div>');
  });

  test('拆开再拼回的 script 标签不会变成可执行标签', () => {
    const result = sanitizeCardHtml({html: '<scr<script>alert(1)</script>ipt>tail'});

    expect(result.html).not.toMatch(/<[^>]*script/i);
    expect(result.html).not.toContain('<script');
    expect(result.removed).toContain('script');
    // 拼回来的 <script> 被当成没闭合的 script，后面一整段按既有规则吞掉，不留代码
    expect(result.html).toBe('');
  });

  test('属性值里的换行与换行分隔的属性都不会溜出 on* 属性', () => {
    const result = sanitizeCardHtml({
      html: '<p class="ctx\nonclick=alert(1)">a</p><p\nonclick="steal()">b</p>',
    });

    expect(result.html).toBe('<p class="ctx">a</p><p>b</p>');
    expect(result.html).not.toMatch(/on[a-z]+\s*=/i);
  });

  test('斜杠自闭合的 svg 事件标签连 tag 一起删掉', () => {
    const result = sanitizeCardHtml({html: '<p>前</p><svg/onload=alert(1)>'});

    expect(result.html).toBe('<p>前</p>');
    expect(result.html).not.toContain('onload');
    expect(result.html).not.toContain('<svg');
    expect(result.removed).toContain('svg');
  });

  test('img 的 onerror 不写进输出，img 标签本身也去掉', () => {
    const result = sanitizeCardHtml({html: '<p>图</p><img onerror=alert(1) src="http://evil.test/x.png">'});

    expect(result.html).toBe('<p>图</p>');
    expect(result.html).not.toContain('onerror');
    expect(result.html).not.toContain('img');
    expect(result.removed).toContain('img');
  });

  test('输出里没有任何可执行属性（兜底自检）', () => {
    const nasty =
      '<p ONMOUSEOVER="a()" style="height:10%" class="ctx">x</p>' +
      '<div style="width:30%">y</div><a href="javascript:b()">z</a>' +
      '<SCRIPT SRC="http://evil.test"></SCRIPT>';

    const result = sanitizeCardHtml({html: nasty, classes: []});

    expect(result.html).toBe('<p style="height:10%" class="ctx">x</p><div style="width:30%">y</div>z');
    expect(result.html).not.toMatch(/on[a-z]+\s*=/i);
    expect(result.html).not.toMatch(/javascript:/i);
    expect(result.html).not.toMatch(/(href|src)\s*=/i);
  });
});
