/**
 * LLM provider layer. Server-side only - API keys never reach the browser.
 *
 * Three real providers, each with native function calling:
 *   gemini    - Google AI Studio REST (generateContent)
 *   groq      - OpenAI-compatible chat completions
 *   anthropic - official @anthropic-ai/sdk
 *
 * If no key is configured the copilot reports a DISABLED state with setup
 * instructions. It never fabricates a conversation.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { ToolCallRecord } from './tools';

export type ProviderName = 'gemini' | 'groq' | 'anthropic';

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ToolSpec {
  name: string;
  description: string;
  jsonSchema: Record<string, unknown>;
}

export interface ProviderRunInput {
  system: string;
  history: ChatTurn[];
  userMessage: string;
  tools: ToolSpec[];
  executeTool: (name: string, args: unknown) => ToolCallRecord;
  maxIterations?: number;
}

export interface ProviderRunOutput {
  text: string;
  calls: ToolCallRecord[];
  provider: ProviderName;
  model: string;
  iterations: number;
  truncated: boolean;
}

export interface ProviderStatus {
  enabled: boolean;
  provider: ProviderName | null;
  model: string | null;
  reason?: string;
  setup?: string[];
  available: ProviderName[];
}

const MAX_ITERATIONS = 8;
/** Tool results are JSON; cap each one so a wide result cannot blow the context. */
const MAX_RESULT_CHARS = 24_000;

function serialiseResult(rec: ToolCallRecord): string {
  const payload = rec.ok
    ? { ok: true, data: rec.result }
    : { ok: false, error: rec.error, instruction: 'Tell the user the tool failed and what you could not determine. Do not invent a result.' };
  let text = JSON.stringify(payload);
  if (text.length > MAX_RESULT_CHARS) {
    text = `${text.slice(0, MAX_RESULT_CHARS)}... [truncated: ask for a narrower slice, e.g. a larger step_days or a single campaign]`;
  }
  return text;
}

export function providerStatus(): ProviderStatus {
  const forced = (process.env.AI_PROVIDER ?? 'auto').toLowerCase();
  const available: ProviderName[] = [];
  if (process.env.GEMINI_API_KEY) available.push('gemini');
  if (process.env.GROQ_API_KEY) available.push('groq');
  if (process.env.ANTHROPIC_API_KEY) available.push('anthropic');

  const modelFor = (p: ProviderName) =>
    p === 'gemini' ? (process.env.GEMINI_MODEL ?? 'gemini-3.5-flash')
      : p === 'groq' ? (process.env.GROQ_MODEL ?? 'openai/gpt-oss-120b')
        : (process.env.ANTHROPIC_MODEL ?? 'claude-opus-5');

  if (forced !== 'auto') {
    const p = forced as ProviderName;
    if (!['gemini', 'groq', 'anthropic'].includes(p)) {
      return { enabled: false, provider: null, model: null, available, reason: `AI_PROVIDER="${forced}" is not a known provider.` };
    }
    if (!available.includes(p)) {
      return {
        enabled: false, provider: null, model: null, available,
        reason: `AI_PROVIDER is set to "${p}" but its API key is not configured.`,
        setup: [`Set ${p.toUpperCase()}_API_KEY in .env.local, then restart the dev server.`],
      };
    }
    return { enabled: true, provider: p, model: modelFor(p), available };
  }

  if (available.length === 0) {
    return {
      enabled: false, provider: null, model: null, available,
      reason: 'No LLM API key is configured, so the AI copilot is disabled.',
      setup: [
        'Copy .env.example to .env.local.',
        'Set GEMINI_API_KEY (free key from https://aistudio.google.com/apikey), or GROQ_API_KEY, or ANTHROPIC_API_KEY.',
        'Restart the dev server. Every other part of the product works without a key.',
      ],
    };
  }
  const chosen = available[0];
  return { enabled: true, provider: chosen, model: modelFor(chosen), available };
}

// ------------------------------------------------------------------ gemini

async function runGemini(input: ProviderRunInput, model: string): Promise<ProviderRunOutput> {
  const key = process.env.GEMINI_API_KEY!;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  type Part =
    | { text: string }
    | { functionCall: { name: string; args?: Record<string, unknown> } }
    | { functionResponse: { name: string; response: { content: string } } };
  interface Content { role: 'user' | 'model'; parts: Part[] }

  const contents: Content[] = [];
  for (const turn of input.history) {
    contents.push({ role: turn.role === 'user' ? 'user' : 'model', parts: [{ text: turn.content }] });
  }
  contents.push({ role: 'user', parts: [{ text: input.userMessage }] });

  const functionDeclarations = input.tools.map((t) => ({
    name: t.name,
    description: t.description,
    parameters: t.jsonSchema,
  }));

  const calls: ToolCallRecord[] = [];
  let iterations = 0;
  const max = input.maxIterations ?? MAX_ITERATIONS;

  while (iterations < max) {
    iterations += 1;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: input.system }] },
        contents,
        tools: [{ functionDeclarations }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 4096 },
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Gemini HTTP ${res.status}: ${body.slice(0, 400)}`);
    }
    const json = await res.json() as {
      candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
      promptFeedback?: { blockReason?: string };
    };
    if (json.promptFeedback?.blockReason) {
      throw new Error(`Gemini blocked the request: ${json.promptFeedback.blockReason}`);
    }
    const parts = json.candidates?.[0]?.content?.parts ?? [];
    const fnCalls = parts.filter((p): p is Extract<Part, { functionCall: unknown }> => 'functionCall' in p);
    const texts = parts.filter((p): p is { text: string } => 'text' in p).map((p) => p.text);

    if (fnCalls.length === 0) {
      return {
        text: texts.join('\n').trim(),
        calls, provider: 'gemini', model, iterations, truncated: false,
      };
    }

    contents.push({ role: 'model', parts: [...(texts.length ? texts.map((t) => ({ text: t })) : []), ...fnCalls] });
    const responseParts: Part[] = [];
    for (const c of fnCalls) {
      const rec = input.executeTool(c.functionCall.name, c.functionCall.args ?? {});
      calls.push(rec);
      responseParts.push({
        functionResponse: { name: c.functionCall.name, response: { content: serialiseResult(rec) } },
      });
    }
    contents.push({ role: 'user', parts: responseParts });
  }

  return {
    text: 'I ran out of tool-call steps before finishing. Here is what I gathered - ask a narrower question for the rest.',
    calls, provider: 'gemini', model, iterations, truncated: true,
  };
}

// -------------------------------------------------------------------- groq

async function runGroq(input: ProviderRunInput, model: string): Promise<ProviderRunOutput> {
  const key = process.env.GROQ_API_KEY!;
  const url = 'https://api.groq.com/openai/v1/chat/completions';

  interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }
  interface Msg {
    role: 'system' | 'user' | 'assistant' | 'tool';
    content?: string | null;
    tool_calls?: ToolCall[];
    tool_call_id?: string;
    name?: string;
  }

  const messages: Msg[] = [{ role: 'system', content: input.system }];
  for (const t of input.history) messages.push({ role: t.role, content: t.content });
  messages.push({ role: 'user', content: input.userMessage });

  const tools = input.tools.map((t) => ({
    type: 'function' as const,
    function: { name: t.name, description: t.description, parameters: t.jsonSchema },
  }));

  const calls: ToolCallRecord[] = [];
  let iterations = 0;
  const max = input.maxIterations ?? MAX_ITERATIONS;

  while (iterations < max) {
    iterations += 1;
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages, tools, tool_choice: 'auto', temperature: 0.2, max_tokens: 4096 }),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Groq HTTP ${res.status}: ${body.slice(0, 400)}`);
    }
    const json = await res.json() as {
      choices?: { message?: Msg; finish_reason?: string }[];
    };
    const msg = json.choices?.[0]?.message;
    if (!msg) throw new Error('Groq returned no message.');

    if (!msg.tool_calls?.length) {
      return { text: (msg.content ?? '').trim(), calls, provider: 'groq', model, iterations, truncated: false };
    }

    messages.push({ role: 'assistant', content: msg.content ?? '', tool_calls: msg.tool_calls });
    for (const c of msg.tool_calls) {
      let args: unknown = {};
      try {
        args = c.function.arguments ? JSON.parse(c.function.arguments) : {};
      } catch {
        args = {};
      }
      const rec = input.executeTool(c.function.name, args);
      calls.push(rec);
      messages.push({ role: 'tool', tool_call_id: c.id, name: c.function.name, content: serialiseResult(rec) });
    }
  }

  return {
    text: 'I ran out of tool-call steps before finishing. Ask a narrower question for the rest.',
    calls, provider: 'groq', model, iterations, truncated: true,
  };
}

// --------------------------------------------------------------- anthropic

async function runAnthropic(input: ProviderRunInput, model: string): Promise<ProviderRunOutput> {
  const client = new Anthropic();
  const tools: Anthropic.Tool[] = input.tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.jsonSchema as Anthropic.Tool.InputSchema,
  }));

  const messages: Anthropic.MessageParam[] = [];
  for (const t of input.history) messages.push({ role: t.role, content: t.content });
  messages.push({ role: 'user', content: input.userMessage });

  const calls: ToolCallRecord[] = [];
  let iterations = 0;
  const max = input.maxIterations ?? MAX_ITERATIONS;

  while (iterations < max) {
    iterations += 1;
    const response = await client.messages.create({
      model,
      max_tokens: 8000,
      system: input.system,
      tools,
      messages,
    });

    if (response.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: response.content });
      continue;
    }

    const toolUses = response.content.filter(
      (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
    );
    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();

    if (toolUses.length === 0) {
      return { text, calls, provider: 'anthropic', model, iterations, truncated: false };
    }

    messages.push({ role: 'assistant', content: response.content });
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const u of toolUses) {
      const rec = input.executeTool(u.name, u.input);
      calls.push(rec);
      results.push({
        type: 'tool_result',
        tool_use_id: u.id,
        content: serialiseResult(rec),
        is_error: !rec.ok,
      });
    }
    messages.push({ role: 'user', content: results });
  }

  return {
    text: 'I ran out of tool-call steps before finishing. Ask a narrower question for the rest.',
    calls, provider: 'anthropic', model, iterations, truncated: true,
  };
}

// ------------------------------------------------------------------ facade

export async function runProvider(input: ProviderRunInput): Promise<ProviderRunOutput> {
  const status = providerStatus();
  if (!status.enabled || !status.provider || !status.model) {
    throw new Error(status.reason ?? 'No LLM provider is configured.');
  }
  switch (status.provider) {
    case 'gemini': return runGemini(input, status.model);
    case 'groq': return runGroq(input, status.model);
    case 'anthropic': return runAnthropic(input, status.model);
    default: throw new Error(`Unsupported provider: ${status.provider}`);
  }
}
