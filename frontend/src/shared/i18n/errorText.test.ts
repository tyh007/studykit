import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { errorDetail, errorKnown, errorText, setActiveLocale } from './errorText';
import { loadLocale } from './translate';

beforeAll(() => loadLocale('zh-CN'));
afterEach(() => setActiveLocale('en-GB'));

describe('error text in the interface language', () => {
  it('English shows the message as it was, without a function-name prefix', () => {
    expect(errorText(new Error('updatePoint: a point needs a title.'), 'Could not save.')).toBe('a point needs a title.');
    expect(errorText(new Error('Scratch s1 not found.'))).toBe('Scratch s1 not found.');
    expect(errorText(null, 'Could not save.')).toBe('Could not save.');
    expect(errorDetail(new Error('Failed to fetch'))).toBe('Failed to fetch');
  });

  it('Chinese translates what a person can act on and never shows other English sentences', () => {
    setActiveLocale('zh-CN');
    expect(errorText(new Error('updatePoint: a point needs a title.'), '保存失败')).toBe('内容不能为空。');
    expect(errorText(new Error('Failed to fetch'))).toBe('连不上服务器，检查网络后再试。');
    expect(errorText(new Error('Invalid email or password'))).toBe('邮箱或密码不对。');
    expect(errorText(new Error('The selected PDF exceeds the 50 MB limit.'))).toBe('文件超过 50 MB 了。');
    expect(errorText(new Error('Scratch s1 not found.'))).toBe('要找的内容已经不在了，可能被删掉了。');
    // Unknown: the screen's own fallback, else a plain "did not work".
    expect(errorText(new Error('Citation processor did not expose a CSL style registry.'), '保存失败')).toBe('保存失败');
    expect(errorText(new Error('Citation processor did not expose a CSL style registry.'))).toBe('没有成功。');
    // Inside a sentence: known reasons translated, others kept.
    expect(errorDetail(new Error('Request timed out'))).toBe('等太久没有回应，过一会儿再试。');
    expect(errorDetail(new Error('ENOSPC'))).toBe('ENOSPC');
  });

  it('an optional reason: shown in English, in Chinese only when known', () => {
    expect(errorKnown(new Error('Network down'))).toBe('Network down');
    setActiveLocale('zh-CN');
    expect(errorKnown(new Error('Failed to fetch'))).toBe('连不上服务器，检查网络后再试。');
    expect(errorKnown(new Error('Network down'))).toBeNull();
    expect(errorKnown('')).toBeNull();
  });
});
