/**
 * 도형 좌표 계산(순수 함수). 차트 라이브러리를 몰라도 되게 숫자만 다룬다.
 *
 * 도형 점은 "일봉 날짜 + 가격"으로 저장한다. 화면에 그릴 때는
 *   날짜 → 지금 봉 주기의 봉 번호(logical index) → x 좌표
 * 로 바꾼다. 주봉 · 월봉에서는 그 날짜가 속한 봉으로 붙으므로 봉 주기를 바꿔도 같은 자리에 있다.
 * 마지막 봉 오른쪽(미래) 자리는 봉 주기별 평균 달력 일수로 날짜를 만들어 저장하고, 거꾸로 읽을 때 같은 규칙으로 돌린다.
 */
import { FIB_LEVELS, type Extend } from './model';

export type TF = 'D' | 'W' | 'M';

const DAY = 86_400_000;
export const dayNum = (d: string) => Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / DAY);
export const dateOfDay = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);

/** 봉 k 개 = 달력 며칠. 일봉은 주 5일, 주봉 7일, 월봉은 31일로 넉넉히 잡아 내림으로 되읽는다. */
const gen = (tf: TF, k: number) => (tf === 'D' ? Math.round((k * 7) / 5) : tf === 'W' ? 7 * k : 31 * k);
const inv = (tf: TF, days: number) => {
  if (tf === 'D') return Math.round((days * 5) / 7);
  const per = tf === 'W' ? 7 : 30.44;
  // 앞쪽(과거)은 우리가 만든 날짜만 들어오므로 반올림, 뒤쪽은 그 봉 구간 안의 날짜를 같은 봉으로 묶어야 해서 내림.
  return days < 0 ? Math.round(days / per) : Math.floor(days / per + 1e-9);
};

export interface TimeIndex {
  /** 날짜 → 봉 번호(정수). 데이터 밖은 늘려서 센다. */
  idxOf(t: string): number;
  /** 봉 번호 → 저장할 날짜 */
  dateOf(i: number): string;
  last: number;
}

export function makeTimeIndex(dates: string[], tf: TF): TimeIndex {
  const last = dates.length - 1;
  const days = dates.map(dayNum);
  return {
    last,
    idxOf(t) {
      if (last < 0 || !t) return 0;
      const d = dayNum(t);
      if (d < days[0]) return inv(tf, d - days[0]);
      if (d > days[last]) return last + inv(tf, d - days[last]);
      // d 이하인 마지막 봉
      let lo = 0;
      let hi = last;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (days[mid] <= d) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    },
    dateOf(i) {
      const k = Math.round(i);
      if (last < 0) return '';
      if (k < 0) return dateOfDay(days[0] - gen(tf, -k));
      if (k > last) return dateOfDay(days[last] + gen(tf, k - last));
      return dates[k];
    },
  };
}

/**
 * 자석: 봉의 시가 · 고가 · 저가 · 종가 중 커서와 화면에서 가장 가까운 가격.
 * y 는 화면 좌표, yOf 는 가격 → 화면 좌표.
 */
export function snapPrice(bar: { o: number; h: number; l: number; c: number } | undefined, y: number, yOf: (p: number) => number | null, free: number): number {
  if (!bar) return free;
  let best = free;
  let bestD = Infinity;
  for (const p of [bar.o, bar.h, bar.l, bar.c]) {
    const py = yOf(p);
    if (py === null) continue;
    const dd = Math.abs(py - y);
    if (dd < bestD) {
      bestD = dd;
      best = p;
    }
  }
  return best;
}

export interface XY {
  x: number;
  y: number;
}

/**
 * 선분을 연장 옵션에 맞춰 화면 가로 범위 [0, w] 끝까지 늘린다.
 * right = a 에서 b 쪽으로 끝까지(광선), both = 양쪽 끝까지. 두 점의 x 가 같으면 세로로 [0, h] 까지 늘린다.
 */
export function extendSeg(a: XY, b: XY, mode: Extend, w: number, h: number): [XY, XY] {
  if (mode === 'none') return [a, b];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx === 0 && dy === 0) return [a, b];
  // 직선 위의 점 a + s·(b-a). 화면 사각형을 벗어나는 s 를 구한다.
  let sMin = -Infinity;
  let sMax = Infinity;
  if (dx !== 0) {
    const s0 = (0 - a.x) / dx;
    const s1 = (w - a.x) / dx;
    sMin = Math.max(sMin, Math.min(s0, s1));
    sMax = Math.min(sMax, Math.max(s0, s1));
  } else {
    const s0 = (0 - a.y) / dy;
    const s1 = (h - a.y) / dy;
    sMin = Math.min(s0, s1);
    sMax = Math.max(s0, s1);
  }
  const at = (s: number): XY => ({ x: a.x + s * dx, y: a.y + s * dy });
  const end = at(Math.max(1, sMax));
  const start = mode === 'both' ? at(Math.min(0, sMin)) : a;
  return [start, end];
}

/** 점에서 선분까지 거리(px) */
export function distToSeg(p: XY, a: XY, b: XY): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const s = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + s * dx), p.y - (a.y + s * dy));
}

export interface SpanInfo {
  /** 가격 차이(원) */
  dp: number;
  /** 변화율(%) */
  pct: number;
  /** 봉 수(부호 있음) */
  bars: number;
  /** 달력 일수(부호 있음) */
  days: number;
  /** 봉당 가격 변화. 같은 봉이면 null */
  perBar: number | null;
  /** 봉당 변화율(%). 같은 봉이면 null */
  perBarPct: number | null;
}

/** 두 점 사이 가격 · 기간 · 변화율. 추세선 정보 라벨과 측정 도구가 같이 쓴다. */
export function spanInfo(a: { t: string; p: number }, b: { t: string; p: number }, ia: number, ib: number): SpanInfo {
  const dp = b.p - a.p;
  const bars = ib - ia;
  return {
    dp,
    pct: a.p === 0 ? 0 : (dp / a.p) * 100,
    bars,
    days: a.t && b.t ? dayNum(b.t) - dayNum(a.t) : 0,
    perBar: bars === 0 ? null : dp / bars,
    perBarPct: bars === 0 || a.p === 0 ? null : (dp / a.p / bars) * 100,
  };
}

/**
 * 피보나치 되돌림 수준 가격. 첫 점(a)이 1, 둘째 점(b)이 0 이다.
 * 저점 → 고점으로 그리면 0 이 고점, 0.618 은 고점에서 61.8% 되돌린 가격.
 */
export function fibPrices(a: number, b: number, levels = FIB_LEVELS.filter((l) => l.on).map((l) => l.level)) {
  return levels.map((level) => ({ level, price: b + (a - b) * level }));
}

/** 추세선(a→b) 위 봉 번호 i 에서의 가격. 같은 봉이면 a 가격. */
export function priceOnLine(ia: number, pa: number, ib: number, pb: number, i: number): number {
  if (ib === ia) return pa;
  return pa + ((pb - pa) * (i - ia)) / (ib - ia);
}

/** 한국 주식 원 단위 표기 */
const nf = new Intl.NumberFormat('ko-KR');
export const won = (p: number) => nf.format(Math.round(p));
export const signed = (v: number, digits = 2) => `${v > 0 ? '+' : ''}${v.toFixed(digits)}`;
export const signedWon = (v: number) => `${v > 0 ? '+' : v < 0 ? '-' : ''}${nf.format(Math.abs(Math.round(v)))}`;

/**
 * 도형 통째 이동: 봉 dI 개 · 가격 dP 만큼. 가로선 · 가로 광선은 가격만, 세로선은 날짜만 움직인다
 * (가로선의 날짜는 핸들 자리일 뿐이라 함께 옮긴다).
 */
export function shiftPts(
  pts: Array<{ t: string; p: number }>,
  kind: string,
  dI: number,
  dP: number,
  ix: Pick<TimeIndex, 'idxOf' | 'dateOf'>,
) {
  return pts.map((q) => ({
    t: dI === 0 || !q.t ? q.t : ix.dateOf(ix.idxOf(q.t) + dI),
    p: kind === 'vline' ? q.p : Math.round((q.p + dP) * 100) / 100,
  }));
}
