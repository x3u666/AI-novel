import { z } from 'zod';
import { CompletionError, generationSchema } from '@/lib/chat-completion';
import { analyze, describe, intensitySchema, planScene, planSchema } from './generation';
import {
  NARRATOR_EVENT_MAX_LENGTH,
  projectNarratorSnapshot,
  type NarratorError,
  type NarratorSnapshot,
  type SignalIntensity,
} from '@/lib/narrator-mode';

export const runtime = 'nodejs';

const DEFAULT_ENGINE_PORT = '8765';
const ENGINE_TIMEOUT_MS = 8_000;
const NO_CACHE = { 'Cache-Control': 'no-store' };

const uuid = z.uuid().transform((value) => value.toLowerCase());
const cue = z.union([z.literal(0), z.literal(1)]);
const counter = z.number().int().nonnegative();
const score = z.number().min(0).max(100);
const activitySchema = z.object({
  activeNeurons: counter,
  networkSpikes: counter,
  scores: z.object({ reward: score, warning: score }).optional(),
}).refine(a => a.activeNeurons <= a.networkSpikes && Boolean(a.activeNeurons) === Boolean(a.networkSpikes));
const eventFingerprint = z.string().regex(/^[0-9a-f]{64}$/).optional();
const eventText = z.string().trim().min(1).max(NARRATOR_EVENT_MAX_LENGTH);
const errorSchema = z.object({ code: z.string().min(1), error: z.string().min(1) });
const requestSchema = z.union([
  z.strictObject({ type: z.literal('start'), sessionId: uuid }),
  z.strictObject({
    type: z.literal('turn'), sessionId: uuid, turnId: uuid, afterTurn: uuid.nullable(), event: eventText,
    free: z.literal(true).optional(), generation: generationSchema,
  }),
  z.strictObject({
    type: z.literal('turn'), sessionId: uuid, turnId: uuid, afterTurn: uuid.nullable(),
    event: eventText, intensity: intensitySchema, exitOpen: cue.optional(),
  }),
  z.strictObject({
    type: z.literal('turn'), sessionId: uuid, turnId: uuid, afterTurn: uuid.nullable(),
    event: eventText, reward: cue, warning: cue, exitOpen: cue.optional(),
  }),
]);

const snapshotSchema = z.object({
  sessionId: uuid,
  status: z.enum(['starting', 'ready', 'failed']),
  pendingTurnId: uuid.nullable(),
  isRestoring: z.boolean().optional(),
  turns: z.array(z.object({
    turnId: uuid,
    afterTurn: uuid.nullable(),
    event: z.string(),
    revealRelic: cue.optional(),
    prose: z.string().min(1).max(1200).optional(),
    thought: z.string().min(1).max(140).optional(),
    plan: planSchema.optional(),
    intensity: intensitySchema.optional(),
    warningBoost: z.number().min(0).max(0.1).optional(),
    reward: cue,
    warning: cue,
    exitOpen: cue.optional(),
    escaped: z.boolean().optional(),
    action: z.enum(['wait', 'approach', 'withdraw']),
    rewardCount: counter,
    warningCount: counter,
    sourceEvents: counter,
    indirectSpikes: counter,
    activity: activitySchema.optional(),
    sourceSha256: eventFingerprint,
    networkSha256: eventFingerprint,
    startMs: z.number().nonnegative(),
    endMs: z.number().nonnegative(),
    elapsedMs: z.number().nonnegative(),
  }).refine(t => !t.activity || (
    t.activity.activeNeurons >= Math.max(t.rewardCount, t.warningCount) &&
    t.activity.networkSpikes >= t.indirectSpikes &&
    Boolean(t.activity.scores) === Boolean(t.intensity)
  )).refine(t => t.intensity
    ? t.warningBoost !== undefined && t.reward === Number(t.intensity.reward > 0) &&
      t.warning === Number(t.intensity.warning > 0)
    : t.warningBoost === undefined)),
});

// Keep binary scene facts independent of the graded neural input.
function engineSignals({ reward, warning }: SignalIntensity) {
  return { reward: Number(reward > 0), warning: Number(warning > 0), intensity: { reward, warning } };
}

function errorResponse(status: number, code: string, error: string) {
  return Response.json({ code, error } satisfies NarratorError, { status, headers: NO_CACHE });
}

function engineTimeout() {
  return errorResponse(504, 'ENGINE_TIMEOUT', 'Локальный симулятор не ответил вовремя. Повтори запрос.');
}

async function requestEngine(sessionId: string, path: string, method: 'GET' | 'POST' | 'DELETE', body?: object) {
  const configuredPort = process.env.NARRATOR_ENGINE_PORT?.trim() || DEFAULT_ENGINE_PORT;
  const port = Number(configuredPort);
  if (!/^\d+$/.test(configuredPort) || port < 1 || port > 65_535) {
    return errorResponse(503, 'ENGINE_CONFIG_INVALID', 'Укажи порт локального симулятора в NARRATOR_ENGINE_PORT.');
  }

  const signal = AbortSignal.timeout(ENGINE_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      signal,
    });
  } catch {
    if (signal.aborted) return engineTimeout();
    return errorResponse(503, 'ENGINE_UNAVAILABLE', 'Локальный симулятор недоступен. Запусти его и повтори запрос.');
  }

  if (method === 'DELETE' && response.status === 204) {
    return new Response(null, { status: 204, headers: NO_CACHE });
  }
  const data: unknown = await response.json().catch(() => undefined);
  if (signal.aborted) return engineTimeout();

  if (!response.ok) {
    const result = errorSchema.safeParse(data);
    if (result.success) {
      return Response.json(result.data, { status: response.status, headers: NO_CACHE });
    }
  } else if (method !== 'DELETE' && (response.status === 200 || response.status === 202)) {
    const snapshot = snapshotSchema.safeParse(data);
    if (snapshot.success && snapshot.data.sessionId === sessionId) {
      return Response.json(projectNarratorSnapshot(snapshot.data), {
        status: response.status, headers: NO_CACHE,
      });
    }
  }

  return errorResponse(502, 'ENGINE_RESPONSE_INVALID', 'Локальный симулятор вернул неожиданный ответ.');
}

export async function GET(request: Request) {
  const sessionId = uuid.safeParse(new URL(request.url).searchParams.get('sessionId'));
  if (!sessionId.success) {
    return errorResponse(400, 'INVALID_REQUEST', 'Нужен корректный идентификатор партии.');
  }
  return requestEngine(sessionId.data, `/session/${sessionId.data}`, 'GET');
}

export async function POST(request: Request) {
  const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    return errorResponse(400, 'INVALID_REQUEST', 'Запрос должен содержать JSON.');
  }
  const body: unknown = await request.json().catch(() => undefined);
  const result = requestSchema.safeParse(body);
  if (!result.success) {
    return errorResponse(400, 'INVALID_REQUEST', 'Проверь идентификаторы партии и хода, описание события и признаки сцены.');
  }
  const { type, sessionId, ...turn } = result.data;
  if (type === 'start') {
    return requestEngine(sessionId, '/session', 'POST', { sessionId });
  }
  const path = `/session/${sessionId}`;
  if ('intensity' in turn) {
    return requestEngine(sessionId, path + '/turn', 'POST', { ...turn, ...engineSignals(turn.intensity) });
  }
  // Older browsers may still have a binary request pending in local storage.
  if ('reward' in turn) return requestEngine(sessionId, path + '/turn', 'POST', turn);
  if (!('turnId' in turn)) return errorResponse(400, 'INVALID_REQUEST', 'Нужен ход.');

  const current = await requestEngine(sessionId, path, 'GET');
  if (!current.ok) return current;
  const before = await current.clone().json() as NarratorSnapshot;
  const existing = before.turns.find(t => t.turnId === turn.turnId);
  if (existing) {
    return existing.event === turn.event && existing.afterTurn === turn.afterTurn &&
      (turn.free ? !!existing.plan : existing.revealRelic !== undefined)
      ? current : errorResponse(409, 'TURN_CONFLICT', 'Этот ход уже записан с другими данными.');
  }
  if (before.pendingTurnId === turn.turnId) return current;
  if (before.status !== 'ready' || before.pendingTurnId || before.world.ending ||
      turn.afterTurn !== (before.turns.at(-1)?.turnId ?? null)) {
    return errorResponse(409, 'STALE_TURN', 'Состояние партии изменилось. Обнови страницу.');
  }
  let signals;
  try {
    signals = turn.free ? await planScene(before, turn.event, turn.generation).catch(error => {
      if (error instanceof z.ZodError || error instanceof SyntaxError) return planScene(before, turn.event, turn.generation);
      throw error;
    }) : await analyze(before, turn.event, turn.generation);
  } catch (error) {
    if (error instanceof CompletionError) {
      const code = error.status === 429 ? turn.generation.provider.toUpperCase() + '_LIMIT' : 'ANALYSIS_FAILED';
      return errorResponse(422, code, error.message);
    }
    return errorResponse(422, 'ANALYSIS_FAILED', 'Не удалось разобрать событие. Попробуй отправить его ещё раз.');
  }
  let response = await requestEngine(sessionId, path + '/turn', 'POST', {
    event: turn.event, turnId: turn.turnId, afterTurn: turn.afterTurn, ...signals, ...engineSignals(signals),
  });
  // Python commits the simulated turn first. Never resubmit it to generate prose.
  const deadline = Date.now() + 12000;
  while (response.status === 202 && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 350));
    response = await requestEngine(sessionId, path, 'GET');
  }
  if (response.status !== 200) return response;
  const snapshot = await response.clone().json() as NarratorSnapshot;
  const committed = snapshot.turns.find(t => t.turnId === turn.turnId);
  if (!committed || committed.prose) return response;
  const narration = await describe(before, committed, turn.generation).catch(() => null);
  if (!narration) return response;
  const saved = await requestEngine(sessionId, path + '/prose', 'POST', { turnId: turn.turnId, ...narration });
  return saved.ok ? saved : response;
}

export async function DELETE(request: Request) {
  const sessionId = uuid.safeParse(new URL(request.url).searchParams.get('sessionId'));
  if (!sessionId.success) {
    return errorResponse(400, 'INVALID_REQUEST', 'Нужен корректный идентификатор партии.');
  }
  return requestEngine(sessionId.data, `/session/${sessionId.data}`, 'DELETE');
}
