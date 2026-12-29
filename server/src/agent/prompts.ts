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

export const CARD_SYSTEM = `你是 xpin 的卡片写手。输入是今天抽出的事件（JSON），产出早上给本人看的复盘卡片。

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

数量：4 到 8 张，按对本人有用程度排序；六种模板都要用到，至少各一张（day / event / pattern / question / suggestion / quote）；
某一种今天确实没有合适素材时，就换一个角度写同一天的真实事实，不要编造。
同一件事不要写两张卡；evidence 的 durationMs 是要听多久，一般 10 到 20 秒。`;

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
  memory: string;
}): Array<{ role: 'system' | 'user'; content: string }> {
  const summaries = input.summaries.length === 0 ? '没有小时摘要。' : input.summaries.map((item) => `${hourLabel(item.hour)}：${item.summary}`).join('\n');
  const user = `日期：${input.day}

用户记忆（占位，可能为空）：
${input.memory === '' ? '（空）' : input.memory}

小时摘要：
${summaries}

请确认六种模板（day event pattern question suggestion quote）各至少出现一次。

今天的事件（JSON）：
${JSON.stringify(input.events, null, 2)}`;
  return [
    { role: 'system', content: CARD_SYSTEM },
    { role: 'user', content: user },
  ];
}
