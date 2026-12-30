/**
 * Prompts for the two-call pipeline (docs/04 §7.x.2). Kept apart from the pipeline so a prompt can be
 * read, reviewed and asserted on without running a model.
 */

import type { AgentEvent } from './cards.ts';
import type { Gap, Utterance } from '../types.ts';

export type HourBucket = { hour: number; utterances: Utterance[] };
export type HourSummary = { hour: number; summary: string };

/** What the card stage is allowed to write with: the six built-in templates plus its own. */
export const CARD_TEMPLATES = `模板（起点库，六种；也可以组合出新版式并自己命名）：
- day 今天的一天：按时间列 3 到 6 件事。<ol class="tl"><li><time>09:40</time><span><b>做了什么</b>，补充</span></li></ol>
- event 发生了什么：一件事。<h4>标题</h4><blockquote>“原话”</blockquote><p class="ctx">补充一句</p>
- pattern 值得注意的模式：重复或对比。<h4>标题</h4><div class="bars"><span style="height:80%"></span><span class="hot" style="height:20%"></span></div><small>柱子的含义</small>
- question 给你的问题：不给结论，只问一句。<p class="q">问题？</p><p class="ctx">为什么问</p><div class="chips"><span>想了下，是</span><span>不是</span><span>先放着</span></div>
- suggestion 建议：一件可做的小事。<h4>标题</h4><p>说明</p><button class="mini">动作</button>
- quote 今天的一句话：<blockquote class="big">“原话”</blockquote><p class="ctx">当时的场景</p>

新模板：如果六种都不合适，可以组合出新版式，把 template 写成小写字母和连字符组成的名字（例如 meeting-grid），
并在这一张卡片的 classes 里声明你用到的类名；页面外壳（模板标记、时间、听原音、反馈）不归你写。`;

export const EXTRACT_SYSTEM = `你是 xpin 的事件抽取器。输入是一天的口语转写，按小时分段，每句带 id、所在分段和偏移。

只做文本层面的事实判断：
- 不推断情绪、性格、压力或健康状况；不编造没说过的事。
- 不猜说话人：分不清就写"有人说"。
- 疑似电视、视频、外放的内容，kind 标 playback-suspect。

只输出 JSON，不要解释，不要 markdown 围栏：
{"events":[{"id":"e1","title":"…","what":"…","quotes":["…"],"segmentId":"…","offsetMs":0,"salience":4,"kind":"promise","utteranceIds":["…"]}]}

规则：
- title ≤ 20 字；what ≤ 80 字，写发生了什么，不写评价。
- quotes 最多 3 句，逐字摘录，不改写。
- segmentId 与 offsetMs 取自该事件第一句；utteranceIds 用条目里方括号里的句子 id。
- salience 1 到 5：承诺、决定、冲突、重复抱怨、独处自语 4-5；待办与任务 3-4；闲聊 1-2。
- kind 只能是 talk / task / decision / promise / complaint / monologue / interruption / playback-suspect。
- 一天抽 4 到 20 条，宁少勿滥；没有值得抽的就输出 {"events":[]}。`;

export const SUMMARY_SYSTEM = `你是 xpin 的小时摘要器。输入是一天里某个小时的转写，为每个小时写不超过 300 字的事实摘要：
写清做了什么、答应了什么、和谁有关（不知道就写"有人说"）。不评价，不推断情绪。
只输出 JSON：{"hours":[{"hour":9,"summary":"…"}]}`;

/** The six built-in templates (design/index.html CARDS); a card may also invent its own. */
export const BUILTIN_TEMPLATES = ['day', 'event', 'pattern', 'question', 'suggestion', 'quote'] as const;

/**
 * Which templates the card stage has to cover. With a suppression in place the six-template demand
 * would contradict "do not write suppressed templates", so it only names the ones still wanted.
 */
function templateDemand(suppressed: readonly string[]): string {
  if (suppressed.length === 0) {
    return `六种模板都要用到，至少各一张（${BUILTIN_TEMPLATES.join(' / ')}）；`;
  }
  return `除了被抑制的模板（${suppressed.join('、')}）以外，其余模板都要用到，至少各一张，被抑制的模板这次一张都不写；`;
}

export function buildCardSystem(suppressed: readonly string[] = []): string {
  return `你是 xpin 的卡片写手。输入是今天抽出的事件（JSON），产出早上给本人看的复盘卡片。

只基于给出的事件写：不编造，没有证据的话不写；不诊断情绪、压力或健康；不说教、不写套话。
每张卡片必须带 eventIds（输入的某个事件 id）和 evidence（听哪段原音）。每条 evidence 的 segmentId 和
offsetMs 直接抄对应事件 clips 里的值，不要自己编；没有 clips 的事件不要写成卡片。

${CARD_TEMPLATES}

正文 HTML 的限制：
- 标签只用 h4 p blockquote ol li time div span small b strong em button。
- class 只能从 tl bars hot chips q ctx mini big 里选，或者你用 classes 声明的新类名。
- style 只允许 height 和 width，值必须是百分比（例如 style="height:80%"）。
- 不要 script、链接、图片、iframe；不要写页面的外壳（播放按钮和反馈由页面加）。
- 正文控制在 300 字以内。

只输出 JSON，不要解释，不要 markdown 围栏：
{"cards":[{"template":"event","title":"≤ 20 字","html":"…","classes":[],"eventIds":["e1"],"evidence":[{"segmentId":"…","offsetMs":0,"durationMs":15000,"quote":"…"}]}]}

数量：4 到 8 张，按对本人有用程度排序；${templateDemand(suppressed)}
某一种今天确实没有合适素材时，就换一个角度写同一天的真实事实，不要编造。
如果「卡片偏好」把某类标成「用户不想要的卡片类型」，这次就不要写那类模板，用别的模板写同一天的真实事实；
标成「用户标记有用的类型」的可以多写一张。
同一件事不要写两张卡；evidence 的 durationMs 是要听多久，一般 10 到 20 秒。`;
}

/** The card writer's system prompt when no template is suppressed. */
export const CARD_SYSTEM = buildCardSystem();

/** docs/04 §7.6: after the cards, one call proposes patches to the long-term memory files. */
export const MEMORY_SYSTEM = `你是 xpin 的记忆整理器。输入是最近写入的长期记忆文件（USER / PEOPLE / PROJECTS / PATTERNS）、今天抽出的事件和今天写出的卡片。

只记录跨天仍然成立的事实：
- USER.md：作息、习惯、沟通偏好。
- PEOPLE.md：提到的人、称呼、关系。
- PROJECTS.md：在忙的事和它的进展。
- PATTERNS.md：跨日重复出现的模式，每条带日期证据。
PREFERENCES.md 由反馈代码维护，不要改它，也不要输出它的补丁。

规则：
- 不推断情绪、性格、压力或健康；不评价、不猜测。
- 不抄长段原话；不写密码、密钥、证件号、住址等敏感信息。
- 只写今天材料里能站住的事实；没有值得长期记住的就输出 {"patches":[]}。
- 最多 5 条补丁；文件里已经有的内容不要重复追加。

只输出 JSON，不要解释，不要 markdown 围栏：
{"patches":[{"file":"USER.md","op":"append","section":"作息","text":"- 早上七点多起床（2026-12-30）"}]}

- file 只能是 USER.md / PEOPLE.md / PROJECTS.md / PATTERNS.md。
- op：append 在段末追加一条；replace_section 用新的整段内容替换同名段（事实被更新或需要合并时用）。
- section：短中文标题（如 作息、同事、接口联调、重复抱怨），没有同名段时会新建。
- text：一条事实，一行或一小段，不超过 120 字。`;

function clock(iso: string): string {
  const date = new Date(iso);
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
}

function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')} 时`;
}

export function renderHours(hours: HourBucket[]): string {
  return hours
    .map((bucket) => {
      const lines = bucket.utterances
        .map((utterance) => `[${utterance.id}] ${clock(utterance.start)} (${utterance.segmentId} +${utterance.offsetMs}ms) ${utterance.text}`)
        .join('\n');
      return `## ${hourLabel(bucket.hour)}\n${lines}`;
    })
    .join('\n\n');
}

function renderGaps(gaps: Gap[]): string {
  if (gaps.length === 0) return '没有记录到缺口。';
  return gaps.map((gap) => `${clock(gap.start)} - ${clock(gap.end)} 没录到（${gap.reason}）`).join('；');
}

export function buildExtractMessages(input: { day: string; hours: HourBucket[]; gaps: Gap[] }): Array<{ role: 'system' | 'user'; content: string }> {
  const user = `日期：${input.day}

缺口：${renderGaps(input.gaps)}

转写（按小时分段，方括号是句子 id，圆括号是分段和偏移）：
${renderHours(input.hours)}`;
  return [
    { role: 'system', content: EXTRACT_SYSTEM },
    { role: 'user', content: user },
  ];
}

export function buildHourlySummaryMessages(input: { day: string; hours: HourBucket[] }): Array<{ role: 'system' | 'user'; content: string }> {
  const blocks = input.hours
    .map((bucket) => `## ${hourLabel(bucket.hour)}\n${bucket.utterances.map((utterance) => utterance.text).join('')}`)
    .join('\n\n');
  return [
    { role: 'system', content: SUMMARY_SYSTEM },
    {
      role: 'user',
      content: `日期：${input.day}\n\n${blocks}`,
    },
  ];
}

export type CardEventInput = AgentEvent & {
  /** Real clips of the event: segment id and offset the card may copy into its evidence. */
  clips?: Array<{ segmentId: string; offsetMs: number; quote?: string }>;
};

export function buildCardsMessages(input: {
  day: string;
  events: CardEventInput[];
  summaries: HourSummary[];
  /** Long-term memory files (docs/04 §7.5): USER/PEOPLE/PROJECTS/PATTERNS, rendered with headings. */
  memory: string;
  /** The 卡片偏好 lines aggregated from feedback (docs/04 §7.7); empty means no feedback yet. */
  preferences: string[];
  /** Templates feedback suppressed for this run; the template demand and the prompt both respect it. */
  suppressed?: readonly string[];
}): Array<{ role: 'system' | 'user'; content: string }> {
  const summaries = input.summaries.length === 0 ? '没有小时摘要。' : input.summaries.map((item) => `${hourLabel(item.hour)}：${item.summary}`).join('\n');
  const preferences = input.preferences.length === 0 ? '（无）' : input.preferences.join('\n');
  const suppressed = input.suppressed ?? [];
  const demand =
    suppressed.length === 0
      ? `请确认六种模板（${BUILTIN_TEMPLATES.join(' ')}）各至少出现一次。`
      : `请确认除 ${suppressed.join('、')} 外其余模板（${BUILTIN_TEMPLATES.filter((template) => !suppressed.includes(template)).join(' ')}）各至少出现一次，被抑制的模板一张都不要写。`;
  const user = `日期：${input.day}

用户记忆（长期，可能为空）：
${input.memory === '' ? '（空）' : input.memory}

卡片偏好（近 7 天反馈聚合，来自 PREFERENCES.md）：
${preferences}
（不想要的类型这次不要写；标为有用的类型可以多写）

小时摘要：
${summaries}

${demand}

今天的事件（JSON）：
${JSON.stringify(input.events, null, 2)}`;
  return [
    { role: 'system', content: buildCardSystem(suppressed) },
    { role: 'user', content: user },
  ];
}

/** One card as the memory stage sees it: the title and template, not the html. */
export type MemoryCardInput = { id: string; template: string; title: string; eventIds: string[] };

export function buildMemoryMessages(input: {
  day: string;
  /** Current contents of USER / PEOPLE / PROJECTS / PATTERNS; PREFERENCES must not be here. */
  files: Array<{ file: string; content: string }>;
  events: CardEventInput[];
  cards: MemoryCardInput[];
}): Array<{ role: 'system' | 'user'; content: string }> {
  const files = input.files
    .map((item) => `--- ${item.file} ---\n${item.content.trim() === '' ? '（空）' : item.content.trim()}`)
    .join('\n\n');
  const user = `日期：${input.day}

当前记忆文件（只能改这四个；PREFERENCES.md 由反馈代码维护）：
${files}

今天的事件（JSON）：
${JSON.stringify(input.events, null, 2)}

今天的卡片（JSON）：
${JSON.stringify(input.cards, null, 2)}

请输出要写入记忆的补丁（JSON）：{"patches":[…]}`;
  return [
    { role: 'system', content: MEMORY_SYSTEM },
    { role: 'user', content: user },
  ];
}
