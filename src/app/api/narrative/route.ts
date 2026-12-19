import { chatCompletion, CompletionError, configuredProviders, generationSchema } from '@/lib/chat-completion';
import { z } from 'zod';

const requestSchema = z.object({
  generation: generationSchema,
  systemPrompt: z.string().trim().min(1),
  messages: z.array(z.object({
    role: z.enum(['system', 'assistant', 'user']),
    content: z.string(),
  })).min(1),
});

export function GET() {
  return Response.json(configuredProviders(), { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    return Response.json({ error: 'Запрос должен содержать JSON.' }, { status: 415 });
  }
  const parsed = requestSchema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) {
    return Response.json({ error: 'Нужны инструкции рассказчика и сообщения.' }, { status: 400 });
  }

  const { generation, systemPrompt, messages } = parsed.data;
  try {
    const content = await chatCompletion(generation, {
      messages: [{ role: 'system', content: systemPrompt }, ...messages],
      temperature: 0.85, maxTokens: 2500, timeoutMs: 30_000,
    });
    return Response.json({ content });
  } catch (error) {
    if (error instanceof CompletionError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
