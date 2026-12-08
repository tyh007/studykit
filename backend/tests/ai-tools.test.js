const test = require('node:test');
const assert = require('node:assert/strict');
const { generateWithTools, toolRequestProblem } = require('../lib/ai-providers');

const TOOLS = [{ name: 'add_card', description: 'Add a card', parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }];
const HISTORY = [
  { role: 'system', content: 'You help.' },
  { role: 'user', content: 'Put a card up.' },
  { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'add_card', arguments: { text: 'A' } }], reasoning: 'thinking' },
  { role: 'tool', toolCallId: 'c1', name: 'add_card', content: 'made c7' },
];

async function withFetch(reply, fn) {
  const original = global.fetch;
  const calls = [];
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), body: JSON.parse(options.body) });
    return new Response(JSON.stringify(reply), { status: 200 });
  };
  try {
    return { result: await fn(), calls };
  } finally {
    global.fetch = original;
  }
}

test('OpenAI-compatible: tools and earlier calls go out in its shape; calls and usage come back', async () => {
  const { result, calls } = await withFetch(
    {
      choices: [{ message: { content: null, reasoning_content: 'more', tool_calls: [{ id: 'c2', type: 'function', function: { name: 'add_card', arguments: '{"text":"B"}' } }] } }],
      usage: { prompt_tokens: 120, completion_tokens: 30 },
    },
    () => generateWithTools({ provider: 'deepseek', model: 'm' }, 'k', { messages: HISTORY, tools: TOOLS }),
  );
  const body = calls[0].body;
  assert.equal(body.tools[0].function.name, 'add_card');
  assert.deepEqual(body.messages[2].tool_calls[0].function, { name: 'add_card', arguments: '{"text":"A"}' });
  assert.equal(body.messages[2].reasoning_content, 'thinking');
  assert.deepEqual(body.messages[3], { role: 'tool', tool_call_id: 'c1', content: 'made c7' });
  assert.deepEqual(result.toolCalls, [{ id: 'c2', name: 'add_card', arguments: { text: 'B' } }]);
  assert.deepEqual(result.usage, { input: 120, output: 30 });
  assert.equal(result.reasoning, 'more');
});

test('Anthropic: tool_use and tool_result blocks; the text and calls come back', async () => {
  const { result, calls } = await withFetch(
    { content: [{ type: 'text', text: 'Done.' }, { type: 'tool_use', id: 't2', name: 'add_card', input: { text: 'B' } }], usage: { input_tokens: 90, output_tokens: 12 } },
    () => generateWithTools({ provider: 'anthropic', model: 'm' }, 'k', { messages: HISTORY, tools: TOOLS }),
  );
  const body = calls[0].body;
  assert.equal(body.system, 'You help.');
  assert.equal(body.tools[0].input_schema.type, 'object');
  assert.deepEqual(body.messages[1].content[0], { type: 'tool_use', id: 'c1', name: 'add_card', input: { text: 'A' } });
  assert.deepEqual(body.messages[2], { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'made c7' }] });
  assert.equal(result.content, 'Done.');
  assert.deepEqual(result.toolCalls, [{ id: 't2', name: 'add_card', arguments: { text: 'B' } }]);
  assert.deepEqual(result.usage, { input: 90, output: 12 });
});

test('a malformed tool list is turned away before any provider is called', () => {
  assert.match(toolRequestProblem([], []), /1 to 40/);
  assert.match(toolRequestProblem([{ name: 'bad name', description: 'x', parameters: {} }], []), /name/);
  assert.match(toolRequestProblem(TOOLS, [{ role: 'tool', content: 'x' }]), /toolCallId/);
  assert.equal(toolRequestProblem(TOOLS, HISTORY), null);
});
