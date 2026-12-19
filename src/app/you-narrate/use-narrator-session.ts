'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { NarratorError, NarratorRequest, NarratorSnapshot } from '@/lib/narrator-mode';
import { currentGeneration } from '@/stores/settingsStore';

const STORAGE_KEY = 'ai-novel:narrator-session';
const ENDPOINT = '/api/narrator-mode';
const POLL_DELAY_MS = 1400;
const REQUEST_TIMEOUT_MS = 9000;

type TurnInput = Pick<Extract<NarratorRequest, { type: 'turn' }>, 'event' | 'intensity' | 'exitOpen' | 'free'>;

interface SavedSession {
  free?: boolean;
  opening?: string;
  sessionId: string;
  pending: string | null;
}

class RequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function readSession(): SavedSession | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  const saved = JSON.parse(raw) as SavedSession | null;
  if (!saved || typeof saved.sessionId !== 'string'
    || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(saved.sessionId)
    || (saved.pending !== null && typeof saved.pending !== 'string')) {
    throw new Error('Сохранённые данные партии повреждены.');
  }
  if (saved.pending) {
    const request = JSON.parse(saved.pending) as NarratorRequest | null;
    if (!request || request.sessionId !== saved.sessionId
      || (request.type !== 'start' && request.type !== 'turn')) {
      throw new Error('Сохранённый запрос партии повреждён.');
    }
  }
  return saved;
}

async function request(path: string, method: 'GET' | 'POST' | 'DELETE', signal: AbortSignal, body?: string) {
  const response = await fetch(path, {
    method,
    body,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(method === 'POST' ? 75000 : REQUEST_TIMEOUT_MS)]),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as NarratorError | null;
    throw new RequestError(response.status, payload?.error || 'Сервер не принял запрос.');
  }
  return response;
}

function sessionPath(sessionId: string) {
  return `${ENDPOINT}?${new URLSearchParams({ sessionId })}`;
}

export function useNarratorSession() {
  const [saved, setSaved] = useState<SavedSession | null>(null);
  const [snapshot, setSnapshot] = useState<NarratorSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [needsCheck, setNeedsCheck] = useState(false);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedRef = useRef<SavedSession | null>(null);
  const busyRef = useRef(false);
  const lifecycleRef = useRef<AbortController | null>(null);

  const save = useCallback((next: SavedSession | null) => {
    try {
      if (next) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      throw new Error('Браузер не смог сохранить состояние партии. Проверь доступ к локальному хранилищу.');
    }
    savedRef.current = next;
    setSaved(next);
  }, []);

  const applySnapshot = useCallback((next: NarratorSnapshot, record: SavedSession) => {
    if (next.sessionId !== record.sessionId) throw new Error('Сервер вернул состояние другой партии.');
    setSnapshot(next);
    setNeedsCheck(false);
    setExpired(false);
    setError(null);
    if (!record.pending) return;
    const pending = JSON.parse(record.pending) as NarratorRequest;
    const confirmed = pending.type === 'start'
      ? next.status === 'ready'
      : next.turns.some((turn) => turn.turnId === pending.turnId);
    if (confirmed) {
      save({ ...record, pending: null });
    } else if (pending.type === 'turn' && next.status === 'ready' && !next.pendingTurnId
      && pending.afterTurn !== (next.turns.at(-1)?.turnId ?? null)) {
      save({ ...record, pending: null });
      if (!next.world.ending) {
        setError('Партия уже продолжилась в другой вкладке. Можно задать следующее событие.');
      }
    }
  }, [save]);

  const synchronize = useCallback(async (signal: AbortSignal) => {
    const record = savedRef.current;
    if (!record) return;
    try {
      const response = await request(sessionPath(record.sessionId), 'GET', signal);
      const next = await response.json() as NarratorSnapshot;
      if (!signal.aborted) applySnapshot(next, record);
    } catch (failure) {
      if (signal.aborted) return;
      if (!(failure instanceof RequestError) || failure.status !== 404) throw failure;
      const pending = record.pending ? JSON.parse(record.pending) as NarratorRequest : null;
      setSnapshot(null);
      setNeedsCheck(false);
      if (pending && pending.type === 'start') {
        setError('Сервер ещё не видит эту партию. Можно повторить запрос запуска.');
      } else {
        setExpired(true);
        setError('Локальная партия завершилась или сервер перезапустился. Можно начать новую партию.');
      }
    }
  }, [applySnapshot]);

  const run = useCallback(async (operation: (signal: AbortSignal) => Promise<void>) => {
    const signal = lifecycleRef.current?.signal;
    if (!signal || signal.aborted || busyRef.current) return;
    busyRef.current = true;
    setWorking(true);
    try {
      await operation(signal);
    } catch (failure) {
      if (!signal.aborted) {
        const disconnected = failure instanceof TypeError
          || (failure instanceof DOMException && failure.name === 'TimeoutError');
        setError(disconnected
          ? 'Нет ответа от локального сервера. Проверяем состояние партии.'
          : failure instanceof Error ? failure.message : 'Не удалось получить состояние партии.');
        setNeedsCheck(Boolean(savedRef.current));
      }
    } finally {
      busyRef.current = false;
      if (!signal.aborted) setWorking(false);
    }
  }, []);

  useEffect(() => {
    const lifecycle = new AbortController();
    lifecycleRef.current = lifecycle;
    const timer = window.setTimeout(() => {
      try {
        const record = readSession();
        savedRef.current = record;
        setSaved(record);
        if (record) void run(synchronize);
      } catch {
        setError('Не удалось прочитать данные локальной партии.');
      } finally {
        setLoading(false);
      }
    }, 0);
    return () => {
      window.clearTimeout(timer);
      lifecycle.abort();
    };
  }, [run, synchronize]);

  const shouldPoll = !expired && (needsCheck || snapshot?.status === 'starting'
    || Boolean(snapshot?.pendingTurnId));
  useEffect(() => {
    if (!saved || !shouldPoll) return;
    const timer = window.setInterval(() => void run(synchronize), POLL_DELAY_MS);
    return () => window.clearInterval(timer);
  }, [run, saved, shouldPoll, synchronize]);

  async function send(record: SavedSession, signal: AbortSignal) {
    if (!record.pending) return;
    const response = await request(ENDPOINT, 'POST', signal, record.pending).catch(failure => {
      if (failure instanceof RequestError && failure.status === 422) {
        save({ ...record, pending: null });
        setError(failure.message);
        return null;
      }
      throw failure;
    });
    if (!response) return false;
    const next = await response.json() as NarratorSnapshot;
    if (!signal.aborted) applySnapshot(next, record);
    return true;
  }

  async function begin(signal: AbortSignal, opening?: string) {
    if (signal.aborted || savedRef.current) return;
    const sessionId = crypto.randomUUID();
    const pending: NarratorRequest = { type: 'start', sessionId };
    const record = { sessionId, pending: JSON.stringify(pending), free: !!opening, opening };
    save(record);
    setError(null);
    await send(record, signal);
  }

  async function start(opening?: string) {
    await run(signal => begin(signal, opening));
  }

  const canSubmit = saved !== null && !saved.pending && snapshot?.status === 'ready'
    && !snapshot.world.ending && !snapshot.pendingTurnId && !needsCheck && !working && !expired;

  async function submitTurn(input: TurnInput) {
    let queued = false;
    await run(async (signal) => {
      const current = savedRef.current;
      if (!canSubmit || !snapshot || !current || current.pending) return;
      const pending: NarratorRequest = {
        type: 'turn',
        sessionId: current.sessionId,
        turnId: crypto.randomUUID(),
        afterTurn: snapshot.turns.at(-1)?.turnId ?? null,
        generation: input.intensity ? undefined : currentGeneration(),
        ...input,
      };
      const record = { ...current, opening: undefined, pending: JSON.stringify(pending) };
      save(record);
      setError(null);
      queued = Boolean(await send(record, signal));
    });
    return queued;
  }

  async function retry() {
    await run(async (signal) => {
      const record = savedRef.current;
      if (!record?.pending || expired || snapshot?.world.ending
        || snapshot?.status === 'starting' || snapshot?.pendingTurnId) return;
      setError(null);
      await send(record, signal);
    });
  }

  async function deleteSession(signal: AbortSignal, allowMissing: boolean) {
    const record = savedRef.current;
    if (!record) return false;
    try {
      await request(sessionPath(record.sessionId), 'DELETE', signal);
    } catch (failure) {
      if (!(allowMissing && failure instanceof RequestError && failure.status === 404)) throw failure;
    }
    if (signal.aborted) return false;
    save(null);
    setSnapshot(null);
    setError(null);
    setExpired(false);
    setNeedsCheck(false);
    return true;
  }

  async function end() {
    await run(async (signal) => { await deleteSession(signal, true); });
  }

  async function replay() {
    await run(async (signal) => {
      if (!snapshot?.world.ending) return;
      if (await deleteSession(signal, false)) await begin(signal);
    });
  }

  const pendingRequest = saved?.pending ? JSON.parse(saved.pending) as NarratorRequest : null;
  return {
    free: saved?.free || !!snapshot?.turns[0]?.plan,
    opening: saved?.opening,
    snapshot, loading, working, expired, error, canSubmit,
    hasSession: saved !== null,
    hasPending: Boolean(saved?.pending || snapshot?.pendingTurnId),
    pendingEvent: pendingRequest?.type === 'turn' ? pendingRequest.event : null,
    canRetry: Boolean(saved?.pending) && !working && !expired && !needsCheck && !snapshot?.world.ending
      && snapshot?.status !== 'starting' && snapshot?.status !== 'failed' && !snapshot?.pendingTurnId,
    checking: needsCheck,
    start, submitTurn, retry, end, replay,
  };
}
