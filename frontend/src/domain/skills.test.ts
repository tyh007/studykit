import { describe, expect, it } from 'vitest';
import { BUILTIN_SKILLS } from './skills';
import { enGB } from '../shared/i18n/messages/en-GB';
import { zhCN } from '../shared/i18n/messages/zh-CN';

describe('built-in skills', () => {
  it('the English shown on the Skills page is exactly what the model is sent; each has a Chinese version', () => {
    for (const skill of BUILTIN_SKILLS) {
      const key = `conversation.skill.${skill.key}.instructions` as const;
      expect(enGB[key]).toBe(skill.instructions);
      expect(typeof zhCN[key]).toBe('string');
    }
  });
});
