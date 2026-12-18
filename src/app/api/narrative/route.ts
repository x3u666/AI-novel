import { NextResponse } from 'next/server';
import { z } from 'zod';

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODEL = 'openai/gpt-oss-120b';
const TIMEOUT_MS = 30_000;

const requestSchema = z.object({
  systemPrompt: z.string().trim().min(1),
  messages: z.array(z.object({
    role: z.enum(['system', 'assistant', 'user']),
    content: z.string(),
  })).min(1),
});

function groqError(status: number): string {
  switch (status) {
    case 401:
      return 'Groq отклонил API-ключ. Проверь GROQ_API_KEY в файле .env.';
    case 403:
    case 404:
      return 'У проекта Groq нет доступа к выбранной модели.';
    case 429:
      return 'Достигнут лимит Groq. Попробуй ещё раз немного позже.';
    default:
      return 'Groq не смог обработать запрос. Попробуй ещё раз.';
  }
}

export async function POST(request: Request) {
  const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    return NextResponse.json({ error: 'Запрос должен содержать JSON.' }, { status: 415 });
  }
  const parsed = requestSchema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Нужны инструкции рассказчика и сообщения.' }, { status: 400 });
  }

  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json({ error: 'Для классического режима укажи GROQ_API_KEY в .env.' }, { status: 503 });
  }

  const { systemPrompt, messages } = parsed.data;
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const response = await fetch(GROQ_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        reasoning_effort: 'low',
        max_completion_tokens: 2500,
        temperature: 0.85,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
      }),
      signal,
    });

    if (!response.ok) {
      await response.body?.cancel();
      console.error('[Groq] Completion failed', { status: response.status });
      return NextResponse.json({ error: groqError(response.status) }, { status: response.status });
    }

    const data = await response.json();
    const content: unknown = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      return NextResponse.json({ error: 'Groq вернул пустой ответ. Попробуй ещё раз.' }, { status: 502 });
    }
    return NextResponse.json({ content });
  } catch {
    if (signal.aborted) {
      return NextResponse.json({ error: 'Groq не ответил вовремя. Попробуй ещё раз.' }, { status: 504 });
    }
    return NextResponse.json({ error: 'Не удалось получить ответ от Groq. Попробуй ещё раз.' }, { status: 502 });
  }
}
