'use client';

/**
 * 개발 화면용 가짜 도형 저장소. localStorage 에 두어 새로고침 뒤에도 남는지 시험할 수 있다.
 *   ?seed=legacy  구버전 hline · trend · 모르는 항목을 넣고 시작
 *   ?seed=many    도형 100개를 넣고 시작(성능 점검)
 *   ?fail=save|load|413  저장 · 불러오기 실패 흉내
 */
import { useMemo } from 'react';
import PriceChart, { type ChartBar, type PatternInfo } from '@/components/PriceChart';
import { SaveError, type DrawingsApi } from '@/components/chart-drawing/useDrawings';

interface Fixture {
  bars: ChartBar[];
  patterns: PatternInfo[];
  flowMarkers: never[];
  lines: never[];
  investorLabels: Record<string, string>;
}

const KEY = 'dev-drawings-005930';

function seedOf(kind: string | null, bars: ChartBar[]): unknown[] | null {
  const d = (i: number) => bars[Math.max(0, bars.length - i)].date;
  const c = (i: number) => Number(bars[Math.max(0, bars.length - i)].c);
  if (kind === 'legacy')
    return [
      { id: 'old1', type: 'hline', price: Math.round(c(1) * 0.95) },
      { id: 'old2', type: 'hline', price: Math.round(c(1) * 1.05), label: '저항' },
      { id: 'old3', type: 'trend', t1: d(110), p1: c(110), t2: d(20), p2: c(20) },
      { id: 'future', v: 3, type: 'gann', pts: [] },
    ];
  if (kind === 'many')
    return Array.from({ length: 100 }, (_, k) => ({
      id: `m${k}`,
      v: 2,
      type: k % 4 === 0 ? 'hline' : k % 4 === 1 ? 'rect' : 'trend',
      pts: [
        { t: d(120 - (k % 100)), p: c(1) * (0.8 + (k % 17) / 40) },
        { t: d(60 - (k % 50)), p: c(1) * (0.85 + (k % 13) / 35) },
      ].slice(0, k % 4 === 0 ? 1 : 2),
      style: { color: ['fg', '#ff5165', '#4a8dff', '#f2c14e'][k % 4], width: 1, dash: 'solid' },
      extend: k % 4 === 2 ? 'right' : 'none',
    }));
  return null;
}

export default function DevChart({ data }: { data: Fixture }) {
  const api = useMemo<DrawingsApi>(() => {
    if (typeof window === 'undefined') return { load: () => new Promise(() => {}), save: async () => {} };
    const q = new URLSearchParams(window.location.search);
    const fail = q.get('fail');
    const seed = seedOf(q.get('seed'), data.bars);
    if (seed) localStorage.setItem(KEY, JSON.stringify(seed));
    const w = window as unknown as { __saves?: number; __lastSave?: unknown };
    w.__saves = 0;
    return {
      async load() {
        await new Promise((r) => setTimeout(r, 150));
        if (fail === 'load') throw new Error('load');
        return JSON.parse(localStorage.getItem(KEY) ?? '[]');
      },
      async save(_symbol, items) {
        await new Promise((r) => setTimeout(r, 120));
        if (fail === 'save') throw new SaveError(500);
        if (fail === '413') throw new SaveError(413);
        w.__saves = (w.__saves ?? 0) + 1;
        w.__lastSave = items;
        localStorage.setItem(KEY, JSON.stringify(items));
      },
    };
  }, [data.bars]);

  return (
    <main className="mx-auto max-w-[1280px] px-4 py-6">
      <p className="mb-3 text-[12px] text-faint">개발 화면 · 삼성전자 공개 시세 픽스처 · 도형은 이 브라우저에만 저장돼요</p>
      <PriceChart
        symbol="005930"
        bars={data.bars}
        patterns={data.patterns}
        flowMarkers={data.flowMarkers ?? []}
        supportLines={data.lines ?? []}
        investorLabels={data.investorLabels}
        drawingsApi={api}
      />
    </main>
  );
}
