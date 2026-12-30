import {
  createInboxClient,
  dayKey,
  deliveredAt,
  HttpError,
  UnauthorizedError,
  yesterdayKey,
} from '../../src/inbox/api';

type Call = {url: string; method: string; headers: Record<string, string>; body: unknown};

/** Minimal Response stand-in; `fetch` in the app is RN's, this is the test double. */
function jsonResponse(status: number, payload: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as unknown as Response;
}

function makeFetch(routes: Array<{match: (call: Call) => boolean; respond: (call: Call) => unknown}>) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    const url = String(input);
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries((init?.headers ?? {}) as Record<string, string>)) {
      headers[key.toLowerCase()] = value;
    }
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const call: Call = {url, method: init?.method ?? 'GET', headers, body};
    calls.push(call);
    const route = routes.find(entry => entry.match(call));
    if (route === undefined) throw new Error(`unexpected request ${call.method} ${call.url}`);
    return route.respond(call) as Response;
  }) as unknown as typeof fetch;
  return {fetchImpl, calls};
}

const CARD = {
  id: 'c-2026-12-29-01',
  day: '2026-12-29',
  template: 'event',
  title: '和同事过接口文档',
  html: '<h4>和同事过接口文档</h4>',
  evidence: [
    {start: '2026-12-29T14:02:00+08:00', end: '2026-12-29T14:02:48+08:00', segmentId: 'seg-a', offsetMs: 0},
  ],
  eventIds: [],
  feedback: null,
  createdAt: '2026-12-29T23:02:11.000+08:00',
  runId: 3,
};

const client = (routes: Array<{match: (c: Call) => boolean; respond: (c: Call) => unknown}>) => {
  const {fetchImpl, calls} = makeFetch(routes);
  return {
    calls,
    inbox: createInboxClient({serverUrl: 'http://10.0.2.2:8790', token: 'token-a', fetchImpl}),
  };
};

describe('收件箱 API · 读卡片', () => {
  test('GET /v1/inbox/{day} 带 Bearer token，返回规范化的卡片', async () => {
    const {inbox, calls} = client([
      {match: c => c.url.endsWith('/v1/inbox/2026-12-29'), respond: () => jsonResponse(200, {day: '2026-12-29', cards: [CARD]})},
    ]);

    const cards = await inbox.fetchInbox('2026-12-29');

    expect(calls[0]!.url).toBe('http://10.0.2.2:8790/v1/inbox/2026-12-29');
    expect(calls[0]!.method).toBe('GET');
    expect(calls[0]!.headers.authorization).toBe('Bearer token-a');
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({id: CARD.id, template: 'event', title: CARD.title, feedback: null});
    expect(cards[0]!.evidence[0]).toMatchObject({segmentId: 'seg-a', offsetMs: 0});
  });

  test('401 抛出未配对，界面据此提示重新配对', async () => {
    const {inbox} = client([{match: () => true, respond: () => jsonResponse(401, {error: 'unauthorized'})}]);
    await expect(inbox.fetchInbox('2026-12-29')).rejects.toBeInstanceOf(UnauthorizedError);
  });

  test('返回体读不出卡片时按失败处理，不当成空收件箱', async () => {
    const {inbox} = client([{match: () => true, respond: () => jsonResponse(200, {day: '2026-12-29'})}]);
    await expect(inbox.fetchInbox('2026-12-29')).rejects.toThrow('收件箱读不出来');
  });

  test('卡片声明的 classes 留在卡片上，非字符串丢掉', async () => {
    const {inbox} = client([
      {
        match: () => true,
        respond: () =>
          jsonResponse(200, {
            day: '2026-12-29',
            cards: [
              {...CARD, classes: ['moodring', 7, null, 'ok']},
              {...CARD, id: 'c2'},
            ],
          }),
      },
    ]);

    const cards = await inbox.fetchInbox('2026-12-29');
    expect(cards[0]!.classes).toEqual(['moodring', 'ok']);
    expect(cards[1]!.classes).toBeUndefined();
  });

  test('坏卡片被丢掉，好卡片留下', async () => {
    const {inbox} = client([
      {
        match: () => true,
        respond: () =>
          jsonResponse(200, {
            day: '2026-12-29',
            cards: [CARD, {id: ''}, {title: '没有 id'}, {...CARD, id: 'c2', feedback: 'maybe'}, null],
          }),
      },
    ]);
    const cards = await inbox.fetchInbox('2026-12-29');
    expect(cards.map(c => c.id)).toEqual([CARD.id, 'c2']);
    expect(cards[1]!.feedback).toBeNull();
  });

  test('服务器没有响应时报网络错误', async () => {
    const fetchImpl = (async () => {
      throw new Error('Network request failed');
    }) as unknown as typeof fetch;
    const inbox = createInboxClient({serverUrl: 'http://x', token: 't', fetchImpl});
    await expect(inbox.fetchInbox('2026-12-29')).rejects.toThrow('连不上电脑端');
  });

  test('服务器 5xx 报状态码', async () => {
    const {inbox} = client([{match: () => true, respond: () => jsonResponse(500, {error: 'internal'})}]);
    await expect(inbox.fetchInbox('2026-12-29')).rejects.toThrow(HttpError);
  });

  test('单次请求挂住时按超时报错，并中止底层 fetch', async () => {
    jest.useFakeTimers();
    try {
      let aborted = false;
      const fetchImpl = ((_input: string, init?: RequestInit) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true;
        });
        return new Promise(() => {});
      }) as unknown as typeof fetch;
      const inbox = createInboxClient({
        serverUrl: 'http://10.0.2.2:8790',
        token: 'token-a',
        fetchImpl,
        timeoutMs: 1_000,
      });

      let failure: unknown;
      inbox.fetchInbox('2026-12-29').catch(error => {
        failure = error;
      });
      await jest.advanceTimersByTimeAsync(1_500);

      expect(failure).toBeInstanceOf(Error);
      expect(String(failure)).toContain('请求超时');
      expect(aborted).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  test('生成请求沿用整段生成的超时预算，不被单次请求超时提前掐断', async () => {
    jest.useFakeTimers();
    try {
      let postAborted = false;
      const fetchImpl = ((input: string, init?: RequestInit) => {
        if (String(input).endsWith('/generate')) {
          init?.signal?.addEventListener('abort', () => {
            postAborted = true;
          });
          return new Promise(resolve => {
            setTimeout(() => resolve(jsonResponse(200, {day: '2026-12-29', cards: [CARD]})), 1_000);
          });
        }
        throw new Error(`unexpected ${input}`);
      }) as unknown as typeof fetch;
      const inbox = createInboxClient({
        serverUrl: 'http://10.0.2.2:8790',
        token: 'token-a',
        fetchImpl,
        timeoutMs: 100,
      });

      const pending = inbox.generate('2026-12-29', {timeoutMs: 5_000, pollMs: 1});
      await jest.advanceTimersByTimeAsync(500);
      expect(postAborted).toBe(false);

      await jest.advanceTimersByTimeAsync(600);
      const cards = await pending;
      expect(cards.map(card => card.id)).toEqual([CARD.id]);
    } finally {
      jest.useRealTimers();
    }
  });

  test('没有服务器地址时不发请求', async () => {
    const fetchImpl = (async () => {
      throw new Error('should not be called');
    }) as unknown as typeof fetch;
    const inbox = createInboxClient({serverUrl: '', token: '', fetchImpl});
    await expect(inbox.fetchInbox('2026-12-29')).rejects.toThrow('还没配置电脑地址');
  });
});

describe('收件箱 API · 写反馈', () => {
  test('POST /v1/cards/{id}/feedback 写入 not_useful', async () => {
    const {inbox, calls} = client([{match: () => true, respond: () => jsonResponse(200, {card: CARD})}]);

    await inbox.sendFeedback('c-2026-12-29-01', 'not_useful');

    expect(calls[0]!.url).toBe('http://10.0.2.2:8790/v1/cards/c-2026-12-29-01/feedback');
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.headers.authorization).toBe('Bearer token-a');
    expect(calls[0]!.headers['content-type']).toBe('application/json');
    expect(calls[0]!.body).toEqual({feedback: 'not_useful'});
  });

  test('撤销走 DELETE /v1/cards/{id}/feedback，不再发 feedback: null 的 POST', async () => {
    const {inbox, calls} = client([{match: () => true, respond: () => jsonResponse(200, {card: {...CARD, feedback: null}})}]);

    await inbox.sendFeedback('c-2026-12-29-01', null);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('DELETE');
    expect(calls[0]!.url).toBe('http://10.0.2.2:8790/v1/cards/c-2026-12-29-01/feedback');
    expect(calls[0]!.headers.authorization).toBe('Bearer token-a');
  });

  test.each([404, 405])('电脑端没有 DELETE（%i）时退回 POST feedback: null', async status => {
    const {inbox, calls} = client([
      {match: c => c.method === 'DELETE', respond: () => jsonResponse(status, {error: 'not_found'})},
      {match: c => c.method === 'POST', respond: () => jsonResponse(200, {card: {...CARD, feedback: null}})},
    ]);

    await inbox.sendFeedback('c-2026-12-29-01', null);

    expect(calls.map(c => c.method)).toEqual(['DELETE', 'POST']);
    expect(calls[1]!.url).toBe('http://10.0.2.2:8790/v1/cards/c-2026-12-29-01/feedback');
    expect(calls[1]!.body).toEqual({feedback: null});
  });

  test('DELETE 返回 401 时报未配对，不退回 POST', async () => {
    const {inbox, calls} = client([{match: () => true, respond: () => jsonResponse(401, {error: 'unauthorized'})}]);

    await expect(inbox.sendFeedback('c-2026-12-29-01', null)).rejects.toBeInstanceOf(UnauthorizedError);
    expect(calls).toHaveLength(1);
  });

  test('DELETE 返回 5xx 时报状态码，不退回 POST', async () => {
    const {inbox, calls} = client([{match: () => true, respond: () => jsonResponse(500, {error: 'internal'})}]);

    await expect(inbox.sendFeedback('c-2026-12-29-01', null)).rejects.toThrow(HttpError);
    expect(calls).toHaveLength(1);
  });

  test('卡片 id 带特殊字符时 URL 编码', async () => {
    const {inbox, calls} = client([{match: () => true, respond: () => jsonResponse(200, {card: CARD})}]);
    await inbox.sendFeedback('c/2026#1', 'useful');
    expect(calls[0]!.url).toBe('http://10.0.2.2:8790/v1/cards/c%2F2026%231/feedback');
  });

  test('401 时抛出未配对', async () => {
    const {inbox} = client([{match: () => true, respond: () => jsonResponse(401, {error: 'unauthorized'})}]);
    await expect(inbox.sendFeedback('c1', 'useful')).rejects.toBeInstanceOf(UnauthorizedError);
  });

  test('电脑端拒绝未知卡片时报错，调用方据此回滚', async () => {
    const {inbox} = client([{match: () => true, respond: () => jsonResponse(404, {error: 'unknown_card'})}]);
    await expect(inbox.sendFeedback('c404', 'useful')).rejects.toThrow('unknown_card');
  });
});

describe('收件箱 API · 生成卡片', () => {
  test('同步返回 200 直接拿到卡片，不再轮询', async () => {
    const {inbox, calls} = client([
      {match: c => c.method === 'POST', respond: () => jsonResponse(200, {day: '2026-12-29', cards: [CARD]})},
    ]);

    const cards = await inbox.generate('2026-12-29');

    expect(cards.map(c => c.id)).toEqual([CARD.id]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://10.0.2.2:8790/v1/inbox/2026-12-29/generate');
  });

  test('异步返回 202 + runId 时轮询 /v1/runs/{id}，完成后再取卡片', async () => {
    const stages: string[] = [];
    let polls = 0;
    const {inbox, calls} = client([
      {match: c => c.method === 'POST', respond: () => jsonResponse(202, {runId: 12})},
      {
        match: c => c.url.includes('/v1/runs/12'),
        respond: () => {
          polls += 1;
          return polls < 3
            ? jsonResponse(200, {runId: 12, status: 'running'})
            : jsonResponse(200, {runId: 12, status: 'ok', cards: [CARD]});
        },
      },
    ]);

    const cards = await inbox.generate('2026-12-29', {
      pollMs: 1,
      onProgress: stage => stages.push(stage),
    });

    expect(cards.map(c => c.id)).toEqual([CARD.id]);
    expect(calls.filter(c => c.method === 'GET' && c.url.includes('/v1/runs/')).length).toBe(3);
    expect(calls[0]!.method).toBe('POST');
    expect(stages.length).toBeGreaterThan(0);
  });

  test('异步生成完成但响应不带卡片时再读一次收件箱', async () => {
    const {inbox, calls} = client([
      {match: c => c.method === 'POST', respond: () => jsonResponse(202, {runId: 7})},
      {match: c => c.url.includes('/v1/runs/7'), respond: () => jsonResponse(200, {status: 'ok'})},
      {match: c => c.url.endsWith('/v1/inbox/2026-12-29'), respond: () => jsonResponse(200, {day: '2026-12-29', cards: [CARD]})},
    ]);

    const cards = await inbox.generate('2026-12-29', {pollMs: 1});

    expect(cards.map(c => c.id)).toEqual([CARD.id]);
    expect(calls.map(c => c.url.replace('http://10.0.2.2:8790', ''))).toEqual([
      '/v1/inbox/2026-12-29/generate',
      '/v1/runs/7',
      '/v1/inbox/2026-12-29',
    ]);
  });

  test('异步生成失败时抛出电脑端给的原因', async () => {
    const {inbox} = client([
      {match: c => c.method === 'POST', respond: () => jsonResponse(202, {runId: 9})},
      {match: c => c.url.includes('/v1/runs/9'), respond: () => jsonResponse(200, {status: 'failed', error: 'model timeout'})},
    ]);

    await expect(inbox.generate('2026-12-29', {pollMs: 1})).rejects.toThrow('model timeout');
  });

  test('轮询超时后报错，不无限等', async () => {
    const {inbox} = client([
      {match: c => c.method === 'POST', respond: () => jsonResponse(202, {runId: 5})},
      {match: c => c.url.includes('/v1/runs/5'), respond: () => jsonResponse(200, {status: 'running'})},
    ]);

    await expect(
      inbox.generate('2026-12-29', {pollMs: 1, timeoutMs: 5}),
    ).rejects.toThrow('生成超时');
  });

  test('409 already_generated 时直接读已有卡片', async () => {
    const {inbox, calls} = client([
      {match: c => c.method === 'POST', respond: () => jsonResponse(409, {error: 'already_generated', day: '2026-12-29'})},
      {match: c => c.url.endsWith('/v1/inbox/2026-12-29'), respond: () => jsonResponse(200, {day: '2026-12-29', cards: [CARD]})},
    ]);

    const cards = await inbox.generate('2026-12-29');

    expect(cards.map(c => c.id)).toEqual([CARD.id]);
    expect(calls).toHaveLength(2);
  });

  test('409 generating 也当作已经生成，直接读已有卡片', async () => {
    const {inbox, calls} = client([
      {match: c => c.method === 'POST', respond: () => jsonResponse(409, {error: 'generating'})},
      {match: c => c.url.endsWith('/v1/inbox/2026-12-29'), respond: () => jsonResponse(200, {day: '2026-12-29', cards: [CARD]})},
    ]);

    const cards = await inbox.generate('2026-12-29');

    expect(cards.map(c => c.id)).toEqual([CARD.id]);
    expect(calls).toHaveLength(2);
  });

  test('202 既没有卡片也没有 runId 时报错，不去读回一个空收件箱', async () => {
    const {inbox, calls} = client([
      {match: c => c.method === 'POST', respond: () => jsonResponse(202, {day: '2026-12-29', status: 'running'})},
      {match: c => c.url.endsWith('/v1/inbox/2026-12-29'), respond: () => jsonResponse(200, {day: '2026-12-29', cards: []})},
    ]);

    await expect(inbox.generate('2026-12-29')).rejects.toThrow('runId');
    expect(calls).toHaveLength(1);
  });

  test('503 agent_not_configured 时把原因说出来', async () => {
    const {inbox} = client([
      {match: c => c.method === 'POST', respond: () => jsonResponse(503, {error: 'agent_not_configured'})},
    ]);
    await expect(inbox.generate('2026-12-29')).rejects.toThrow('电脑端还没配置卡片模型');
  });
});

describe('收件箱 API · 主题清单与日期', () => {
  const THEME = {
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

  test('GET /themes/themes.json 读出主题清单，坏条目丢掉', async () => {
    const {inbox, calls} = client([
      {
        match: () => true,
        respond: () => jsonResponse(200, {schemaVersion: 1, default: 'hoshizora', themes: [THEME, {id: 'broken'}]}),
      },
    ]);

    const index = await inbox.fetchThemes();

    expect(calls[0]!.url).toBe('http://10.0.2.2:8790/themes/themes.json');
    expect(index.default).toBe('hoshizora');
    expect(index.themes.map(t => t.id)).toEqual(['hoshizora']);
  });

  test('清单读不出来时报错，不用空清单糊弄', async () => {
    const {inbox} = client([{match: () => true, respond: () => jsonResponse(404, {error: 'not_found'})}]);
    await expect(inbox.fetchThemes()).rejects.toThrow(HttpError);
  });

  test('封面地址指向当前主题包的 cover.webp', () => {
    const {inbox} = client([]);
    expect(inbox.coverUrl(THEME)).toBe('http://10.0.2.2:8790/themes/hoshizora/cover.webp');
  });

  test('昨天用本地日期算，跨月也正确', () => {
    expect(dayKey(new Date(2027, 0, 1, 7, 12))).toBe('2027-01-01');
    expect(yesterdayKey(new Date(2027, 0, 1, 7, 12))).toBe('2026-12-31');
    expect(yesterdayKey(new Date(2026, 11, 30, 0, 5))).toBe('2026-12-29');
  });

  test('送到时间取卡片里最晚的 createdAt，显示成本地时刻', () => {
    const cards = [
      {...CARD, createdAt: '2026-12-29T07:02:11.000+08:00'},
      {...CARD, id: 'c2', createdAt: '2026-12-29T07:04:30.000+08:00'},
      {...CARD, id: 'c3', createdAt: undefined},
    ] as never[];
    const delivered = deliveredAt(cards);
    expect(delivered).toMatch(/^\d{1,2}:\d{2}$/);
  });
});
