import {readFileSync} from 'fs';
import {join} from 'path';
import {BOOT_PROMPT_TEXT, BOOT_PROMPT_TITLE} from '../../src/keepalive/copy';

describe('开机通知文案', () => {
  test('告诉用户开机后需要自己点一下开始', () => {
    expect(BOOT_PROMPT_TITLE).toBe('需要你点一下开始');
    expect(BOOT_PROMPT_TEXT).toContain('开始');
  });

  test('和安卓侧 BootPrompt.kt 是同一份文案，不会两边漂移', () => {
    const kotlin = readFileSync(
      join(
        __dirname,
        '../../android/app/src/main/java/com/xpin/recording/BootPrompt.kt',
      ),
      'utf8',
    );
    expect(kotlin).toContain(`const val TITLE = "${BOOT_PROMPT_TITLE}"`);
    expect(kotlin).toContain(`const val TEXT = "${BOOT_PROMPT_TEXT}"`);
  });
});
