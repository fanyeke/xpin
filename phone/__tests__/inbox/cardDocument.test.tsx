import React from 'react';
import {act, render, screen} from '@testing-library/react-native';
import {CardHtml} from '../../src/inbox/CardHtml';
import {cardDocumentHtml} from '../../src/inbox/cardDocument';
import {
  cardWhen,
  evidenceDurationMs,
  evidenceLabel,
  templateAccent,
  templateLabel,
} from '../../src/inbox/format';
import type {Card} from '../../src/inbox/types';
import type {ThemeManifest} from '../../src/inbox/themeVars';

const hoshizora: ThemeManifest = {
  id: 'hoshizora',
  name: '星夜列车',
  cover: 'hoshizora/cover.webp',
  motion: 'soft',
  paper: 'oklch(0.975 0.012 85)',
  paper2: 'oklch(0.945 0.016 85)',
  ink: 'oklch(0.22 0.03 270)',
  muted: 'oklch(0.52 0.03 270)',
  line: 'oklch(0.87 0.02 85)',
  accent: 'oklch(0.58 0.16 25)',
  accent2: 'oklch(0.60 0.08 200)',
  accent3: 'oklch(0.74 0.08 60)',
  onCover: 'oklch(0.98 0.01 85)',
  glow: 'oklch(0.65 0.14 320 / 0.45)',
};

const yukiyo: ThemeManifest = {
  ...hoshizora,
  id: 'yukiyo',
  name: '雪夜车站',
  cover: 'yukiyo/cover.webp',
  accent: 'oklch(0.55 0.09 255)',
};

const card: Card = {
  id: 'c-2026-12-29-04',
  day: '2026-12-29',
  template: 'event',
  title: '和同事过接口文档',
  html: '<h4>和同事过接口文档</h4><blockquote>“文档我周三前给你。”</blockquote><p class="ctx">对方问了分页参数</p>',
  evidence: [
    {
      start: '2026-12-29T14:02:00+08:00',
      end: '2026-12-29T14:02:48+08:00',
      segmentId: 'a3f2',
      offsetMs: 0,
    },
  ],
  feedback: null,
};

describe('卡片文档生成', () => {
  test('正文与当前主题变量装进同一个文档', () => {
    const doc = cardDocumentHtml(card, hoshizora);

    expect(doc).toContain('<body');
    expect(doc).toContain('<h4>和同事过接口文档</h4>');
    expect(doc).toContain('--accent:#c74b47');
    expect(doc).toContain('--paper:#faf6ee');
    expect(doc).toContain('--ink:#151a29');
    expect(doc).toContain('--line:#dad4c6');
    expect(doc).toContain('--serif:');
    expect(doc).toContain('--sans:');
  });

  test('换主题后文档里的变量跟着换', () => {
    const before = cardDocumentHtml(card, hoshizora);
    const after = cardDocumentHtml(card, yukiyo);

    expect(before).not.toBe(after);
    expect(after).not.toContain('--accent:#c74b47');
    expect(after).toMatch(/--accent:#[0-9a-f]{6}/);
    expect(after).toContain('--paper:#faf6ee');
  });

  test('没有主题包时用内置默认值，仍是合法文档', () => {
    const doc = cardDocumentHtml(card, null);
    expect(doc).toContain('--accent:#c74b47');
    expect(doc).toContain('<h4>和同事过接口文档</h4>');
  });

  test('恶意正文在进文档前被剥掉', () => {
    const nasty: Card = {
      ...card,
      html: '<p onclick="steal()">正文</p><script>alert(1)</script><a href="javascript:x()">链接</a>',
    };
    const doc = cardDocumentHtml(nasty, hoshizora);

    expect(doc).toContain('<p>正文</p>');
    expect(doc).not.toContain('alert(1)');
    expect(doc).not.toContain('steal()');
    expect(doc).not.toContain('javascript:');
    expect(doc).not.toContain('onclick');
  });

  test('文档自身不带脚本，高度上报走 WebView 的注入脚本', () => {
    const doc = cardDocumentHtml(card, hoshizora);
    expect(doc).not.toContain('<script');
  });

  test('正文容器带上模板类名，样式按模板区分', () => {
    expect(cardDocumentHtml({...card, template: 'pattern'}, hoshizora)).toContain('class="card pattern"');
    expect(cardDocumentHtml(card, hoshizora)).toContain('.bars>span.hot{background:var(--accent2)}');
  });

  test('卡片声明的类名进白名单，自定义模板的 div 保留下来', () => {
    const custom: Card = {
      ...card,
      template: 'mood',
      classes: ['moodring', '9bad'],
      html: '<div class="moodring moodring-big">x</div><span class="not-declared">y</span>',
    };
    const doc = cardDocumentHtml(custom, hoshizora);

    expect(doc).toContain('<div class="moodring">x</div>');
    expect(doc).not.toContain('not-declared');
  });

  test('没有声明 classes 的卡片，类名照旧只留内置的', () => {
    const doc = cardDocumentHtml({...card, html: '<div class="moodring">x</div>'}, hoshizora);
    expect(doc).not.toContain('moodring');
  });
});

describe('卡片外壳文案', () => {
  test('模板标记的中文名与强调色', () => {
    expect(templateLabel('day')).toBe('今天的一天');
    expect(templateLabel('event')).toBe('发生了什么');
    expect(templateLabel('pattern')).toBe('值得注意的模式');
    expect(templateLabel('question')).toBe('给你的问题');
    expect(templateLabel('suggestion')).toBe('建议');
    expect(templateLabel('quote')).toBe('今天的一句话');
    expect(templateLabel('未知模板')).toBe('卡片');

    expect(templateAccent('event')).toBe('accent');
    expect(templateAccent('pattern')).toBe('accent2');
    expect(templateAccent('question')).toBe('accent3');
    expect(templateAccent('suggestion')).toBe('accent3');
    expect(templateAccent('day')).toBe('accent');
  });

  test('右上角时间：事件跨分钟看区间，其它看证据起点', () => {
    const longEvent: Card = {
      ...card,
      template: 'event',
      evidence: [
        {start: '2026-12-29T14:02:00+08:00', end: '2026-12-29T14:31:00+08:00', segmentId: 'a3f2', offsetMs: 0},
      ],
    };
    expect(cardWhen(longEvent)).toMatch(/^\d{2}:\d{2} 至 \d{2}:\d{2}$/);
    // 同一分钟内的证据只写一个时间，不写成「14:02 至 14:02」
    expect(cardWhen({...card, template: 'event'})).toMatch(/^\d{2}:\d{2}$/);
    expect(cardWhen({...card, template: 'quote'})).toMatch(/^\d{2}:\d{2}$/);
    expect(cardWhen({...card, template: 'day', evidence: []})).toBe('12 月 29 日');
    expect(cardWhen({...card, template: 'pattern'})).toBe('12-29 前后');
  });

  test('证据时长来自 start 与 end，取不到时用默认 15 秒', () => {
    expect(evidenceDurationMs(card.evidence[0]!)).toBe(48000);
    expect(
      evidenceDurationMs({start: '', end: '', segmentId: 's', offsetMs: 0}),
    ).toBe(15000);
    expect(
      evidenceDurationMs({start: 'x', end: 'y', segmentId: 's', offsetMs: 0, durationMs: 9000}),
    ).toBe(9000);
  });

  test('底部证据标记写成 片段 id · 时长', () => {
    expect(evidenceLabel(card)).toBe('片段 a3f2 · 0:48');
    expect(evidenceLabel({...card, evidence: []})).toBe('没有出处');
  });

  test('很长的片段 id 在页脚只留前 8 位，不把整串塞进文案', () => {
    const longId = '3f2a1b4c'.padEnd(44, '5');
    expect(longId).toHaveLength(44);
    const withLongId: Card = {
      ...card,
      evidence: [{...card.evidence[0]!, segmentId: longId}],
    };
    expect(evidenceLabel(withLongId)).toBe('片段 3f2a1b4c… · 0:48');

    const exactlyEight: Card = {
      ...card,
      evidence: [{...card.evidence[0]!, segmentId: 'a3f2b5c6'}],
    };
    expect(evidenceLabel(exactlyEight)).toBe('片段 a3f2b5c6 · 0:48');
  });
});

describe('CardHtml 组件', () => {
  test('用 WebView 渲染文档，禁用滚动与跳转', async () => {
    await render(<CardHtml card={card} theme={hoshizora} testID="html-c1" />);

    const webview = screen.getByTestId('html-c1');
    expect(webview.props.source.html).toContain('<h4>和同事过接口文档</h4>');
    expect(webview.props.source.html).toContain('--accent:#c74b47');
    expect(webview.props.scrollEnabled).toBe(false);
    expect(webview.props.injectedJavaScript).toContain('ReactNativeWebView.postMessage');
    expect(webview.props.originWhitelist).toEqual(['about:blank']);
  });

  test('高度只量 .card 元素，不用视口高度（列表卡撑满一屏的问题）', async () => {
    await render(<CardHtml card={card} theme={hoshizora} testID="html-c1" />);
    const script = screen.getByTestId('html-c1').props.injectedJavaScript as string;

    // 内容不足一屏时 documentElement.scrollHeight 等于视口高度，量它会把卡片自锁在整屏高。
    expect(script).toMatch(/querySelector\(['"]\.card['"]\)/);
    expect(script).toContain('getBoundingClientRect()');
    expect(script).not.toContain('scrollHeight');
    expect(script).not.toContain('offsetHeight');
    // 字体或图片撑开内容后要重新上报。
    expect(script).toContain('ResizeObserver');
  });

  test('报回高度后 WebView 跟着变高，坏数据被忽略', async () => {
    await render(<CardHtml card={card} theme={hoshizora} testID="html-c1" />);
    const webview = screen.getByTestId('html-c1');
    const before = JSON.stringify(webview.props.style);

    await act(async () => {
      webview.props.onMessage({nativeEvent: {data: 'nonsense'}});
    });
    expect(JSON.stringify(screen.getByTestId('html-c1').props.style)).toBe(before);

    await act(async () => {
      screen.getByTestId('html-c1').props.onMessage({nativeEvent: {data: '450'}});
    });
    expect(JSON.stringify(screen.getByTestId('html-c1').props.style)).toContain('450');
  });

  test('WebView 的安全开关逐个锁住：不读写文件、不加载混合内容、只放 about:blank', async () => {
    await render(<CardHtml card={card} theme={hoshizora} testID="html-c1" />);

    const webview = screen.getByTestId('html-c1');
    // 高度上报脚本要跑，所以 JS 开着；卡片文档本身不带脚本（见上一条）。
    expect(webview.props.javaScriptEnabled).toBe(true);
    expect(webview.props.domStorageEnabled).toBe(false);
    expect(webview.props.allowFileAccess).toBe(false);
    expect(webview.props.allowFileAccessFromFileURLs).toBe(false);
    expect(webview.props.allowUniversalAccessFromFileURLs).toBe(false);
    expect(webview.props.mixedContentMode).toBe('never');

    const allow = webview.props.onShouldStartLoadWithRequest as (request: {url: string}) => boolean;
    expect(allow({url: 'about:blank'})).toBe(true);
    expect(allow({url: 'https://evil.test/'})).toBe(false);
    expect(allow({url: 'file:///data/data/com.xpin/cache/x'})).toBe(false);
    expect(allow({url: 'javascript:alert(1)'})).toBe(false);
  });

  test('换主题重渲染后 WebView 的 html 变化', async () => {
    const {rerender} = await render(<CardHtml card={card} theme={hoshizora} testID="html-c1" />);
    const before = screen.getByTestId('html-c1').props.source.html as string;

    await rerender(<CardHtml card={card} theme={yukiyo} testID="html-c1" />);
    const after = screen.getByTestId('html-c1').props.source.html as string;

    expect(after).not.toBe(before);
    expect(after).not.toContain('--accent:#c74b47');
  });
});
