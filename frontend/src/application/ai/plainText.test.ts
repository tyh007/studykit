import { describe, expect, it } from 'vitest';
import { plainText } from './plainText';

describe('AI replies as plain text', () => {
  it('drops Markdown marks and keeps the words and lines', () => {
    const md = '## 结论\n\n你的理解**不完全正确**：\n\n1. **事实**：出现在 `stage 2`。\n* 第二点\n\n\n\n> 睡眠纺锤波与记忆相关。';
    expect(plainText(md)).toBe('结论\n\n你的理解不完全正确：\n\n1. 事实：出现在 stage 2。\n- 第二点\n\n睡眠纺锤波与记忆相关。');
  });

  it('leaves plain text and multiplication alone', () => {
    expect(plainText('2 * 3 = 6\n- one\n- two')).toBe('2 * 3 = 6\n- one\n- two');
  });
});
