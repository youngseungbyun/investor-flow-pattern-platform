'use client';

/**
 * 도형 불러오기 · 되돌리기 기록 · 저장 묶기(600ms) · 실패 재시도.
 * 저장 계약은 예전 그대로 GET/PUT /api/drawings?symbol= (도형 배열 통째).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  commitHistory,
  historyOf,
  redoHistory,
  splitRaw,
  undoHistory,
  type History,
  type Shape, toSaved } from './model';

export class SaveError extends Error {
  constructor(public status: number) {
    super(`save ${status}`);
  }
}

export interface DrawingsApi {
  load(symbol: string): Promise<unknown>;
  save(symbol: string, items: unknown[], keepalive?: boolean): Promise<void>;
}

export const httpDrawingsApi: DrawingsApi = {
  async load(symbol) {
    const r = await fetch(`/api/drawings?symbol=${encodeURIComponent(symbol)}`);
    if (!r.ok) throw new Error(`load ${r.status}`);
    const d = (await r.json()) as { drawings?: unknown };
    return d.drawings ?? [];
  },
  async save(symbol, items, keepalive) {
    const body = JSON.stringify(items);
    const r = await fetch(`/api/drawings?symbol=${encodeURIComponent(symbol)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body,
      // 다른 종목으로 갈 때 보내는 마지막 저장. keepalive 는 본문 64KiB 까지만 된다(한글은 글자당 3바이트라 바이트로 잰다).
      keepalive: keepalive && new TextEncoder().encode(body).length < 60_000,
    });
    if (!r.ok) throw new SaveError(r.status);
  },
};

export type SaveStatus =
  | 'loading'
  | 'loadError'
  | 'idle'
  | 'pending'
  | 'saving'
  | 'saved'
  | 'retrying'
  | 'error'
  | 'tooBig';

export const SAVE_DELAY = 600;
const RETRY_MS = [2000, 5000, 10000];

export function useDrawings(symbol: string, api: DrawingsApi) {
  const [hist, setHist] = useState<History>(() => historyOf([]));
  const [status, setStatus] = useState<SaveStatus>('loading');
  const [unknownCount, setUnknownCount] = useState(0);
  const loaded = useRef(false);
  const skipOnce = useRef<Shape[] | null>(null);
  const unknown = useRef<unknown[]>([]);
  const latest = useRef<Shape[]>([]);
  const dirty = useRef(false);
  const inflight = useRef(false);
  const tries = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const apiRef = useRef(api);
  apiRef.current = api;
  latest.current = hist.now;

  const payload = () => [...latest.current.map(toSaved), ...unknown.current];
  /** 종목 세대. 종목이 바뀌면 늘려서, 앞 종목의 저장 응답 · 재시도가 새 종목 상태를 건드리지 않게 한다. */
  const gen = useRef(0);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (!dirty.current || !loaded.current) return;
    // 동시 요청은 하나. 보내는 중에 바뀌면 끝난 뒤 다시 센다.
    if (inflight.current) return;
    const my = gen.current;
    const body = payload();
    inflight.current = true;
    dirty.current = false;
    setStatus((s) => (s === 'retrying' ? s : 'saving'));
    try {
      await apiRef.current.save(symbol, body);
      if (my !== gen.current) return;
      tries.current = 0;
      if (dirty.current) {
        timer.current = window.setTimeout(() => void flush(), SAVE_DELAY);
      } else {
        setStatus('saved');
        window.setTimeout(() => setStatus((s) => (s === 'saved' ? 'idle' : s)), 1500);
      }
    } catch (e) {
      // 그사이 종목이 바뀌었으면 앞 종목 저장은 접는다(떠날 때 keepalive 로 한 번 더 보냈다).
      if (my !== gen.current) return;
      dirty.current = true;
      if (e instanceof SaveError && e.status === 413) {
        setStatus('tooBig');
      } else if (tries.current < RETRY_MS.length) {
        setStatus('retrying');
        timer.current = window.setTimeout(() => void flush(), RETRY_MS[tries.current++]);
      } else {
        setStatus('error');
      }
    } finally {
      if (my === gen.current) inflight.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);

  /* 불러오기. 끝나기 전이나 실패했을 때는 저장하지 않는다(빈 배열로 덮어쓰지 않게). */
  const loadTicket = useRef(0);
  const load = useCallback(() => {
    const ticket = ++loadTicket.current;
    loaded.current = false;
    setStatus('loading');
    apiRef.current
      .load(symbol)
      .then((raw) => {
        if (ticket !== loadTicket.current) return;
        const { shapes, unknown: rest } = splitRaw(raw);
        unknown.current = rest;
        setUnknownCount(rest.length);
        skipOnce.current = shapes;
        loaded.current = true;
        setHist(historyOf(shapes));
        setStatus('idle');
      })
      .catch(() => {
        if (ticket === loadTicket.current) setStatus('loadError');
      });
  }, [symbol]);

  useEffect(() => {
    load();
    return () => {
      loadTicket.current++;
      window.clearTimeout(timer.current);
      // 다른 종목으로 갈 때는 기다리지 않고 바로 한 번 보낸다.
      if (dirty.current && loaded.current) void apiRef.current.save(symbol, payload(), true).catch(() => {});
      dirty.current = false;
      loaded.current = false;
      gen.current++;
      inflight.current = false;
      tries.current = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  // 저장 안 된 변경이 있으면 떠나기 전에 묻는다.
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (!dirty.current && !inflight.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, []);

  /* 바뀌면 600ms 모아서 저장 */
  useEffect(() => {
    if (!loaded.current) return;
    // 불러온 직후 한 번만 건너뛴다. 되돌리기로 불러온 모양에 돌아온 것은 저장해야 한다.
    if (hist.now === skipOnce.current) {
      skipOnce.current = null;
      return;
    }
    dirty.current = true;
    tries.current = 0;
    setStatus((s) => (s === 'tooBig' ? s : 'pending'));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), SAVE_DELAY);
  }, [hist.now, flush]);

  const change = useCallback((next: Shape[]) => setHist((h) => commitHistory(h, next)), []);
  const undo = useCallback(() => setHist(undoHistory), []);
  const redo = useCallback(() => setHist(redoHistory), []);
  /** 모두 지우기: 이 화면이 그리는 도형만 지운다. 읽지 못한 항목(다른 버전)은 되돌리기 기록 밖이라 지우지 않고 그대로 둔다. */
  const clearAll = useCallback(() => setHist((h) => commitHistory(h, [])), []);

  return {
    shapes: hist.now,
    unknownCount,
    canUndo: hist.past.length > 0,
    canRedo: hist.future.length > 0,
    status,
    /** 불러오기가 끝나야 그릴 수 있다 */
    ready: status !== 'loading' && status !== 'loadError',
    change,
    undo,
    redo,
    clearAll,
    retry: () => {
      if (status === 'loadError') return load();
      tries.current = 0;
      dirty.current = true;
      void flush();
    },
  };
}

export type DrawingStore = ReturnType<typeof useDrawings>;
