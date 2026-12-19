import { z } from 'zod';

// Requests saved before the model selector always used Groq.
export const generationSchema = z.discriminatedUnion('provider', [
  z.strictObject({ provider: z.literal('groq') }),
  z.strictObject({ provider: z.literal('kado'), userId: z.uuid() }),
]).default({ provider: 'groq' });

export type Generation = z.infer<typeof generationSchema>;

const providers = {
  groq: {
    name: 'Groq', key: 'GROQ_API_KEY', model: 'openai/gpt-oss-120b',
    url: 'https://api.groq.com/openai/v1/chat/completions',
  },
  kado: {
    name: 'Kado', key: 'KADO_API_KEY', model: 'kado',
    url: 'https://api.kado.so/v1/chat/completions',
  },
} as const;

export function configuredProviders() {
  return {
    groq: Boolean(process.env[providers.groq.key]?.trim()),
    kado: Boolean(process.env[providers.kado.key]?.trim()),
  };
}

export class CompletionError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface CompletionOptions {
  messages: { role: 'system' | 'assistant' | 'user'; content: string }[];
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
  format?: object;
}

export async function chatCompletion(generation: Generation, options: CompletionOptions): Promise<string> {
  const { name, key, model, url } = providers[generation.provider];
  const apiKey = process.env[key]?.trim();
  if (!apiKey) throw new CompletionError(503, `Укажи ${key} в .env и перезапусти сервер.`);

  const signal = AbortSignal.timeout(options.timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST', cache: 'no-store', redirect: 'error', signal,
      headers: {
        Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json',
        ...(generation.provider === 'kado' && { 'x-kado-web-search': 'off' }),
      },
      body: JSON.stringify({
        model, messages: options.messages, temperature: options.temperature, response_format: options.format,
        ...(generation.provider === 'kado'
          ? { safety_identifier: generation.userId, max_tokens: options.maxTokens }
          : { reasoning_effort: 'low', max_completion_tokens: options.maxTokens }),
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      const { status } = response;
      if (status === 401) throw new CompletionError(status, `${name} отклонил API-ключ. Проверь ${key} в .env.`);
      if (status === 403 || status === 404) throw new CompletionError(status, `У проекта ${name} нет доступа к выбранной модели.`);
      if (status === 429) throw new CompletionError(status, `Достигнут лимит ${name}. Попробуй ещё раз позже.`);
      throw new CompletionError(status, `${name} не смог обработать запрос. Попробуй ещё раз.`);
    }
    const content: unknown = (await response.json())?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new CompletionError(502, `${name} вернул пустой ответ. Попробуй ещё раз.`);
    }
    return content;
  } catch (error) {
    if (error instanceof CompletionError) throw error;
    if (signal.aborted) throw new CompletionError(504, `${name} не ответил вовремя. Попробуй ещё раз.`);
    throw new CompletionError(502, `Не удалось получить ответ от ${name}. Попробуй ещё раз.`);
  }
}
