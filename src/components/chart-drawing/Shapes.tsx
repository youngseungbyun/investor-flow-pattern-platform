'use client';

/**
 * 도형 하나를 SVG 로 그린다. 좌표 변환은 Viewport 가 하고 여기는 모양만 안다.
 * 선마다 투명한 굵은 선을 겹쳐 고르기 판정을 브라우저에 맡긴다.
 */
import { Lock } from '@phosphor-icons/react/dist/ssr';
import { memo, type ReactNode } from 'react';
import { extendSeg, fibPrices, priceOnLine, signed, signedWon, spanInfo, won, type TimeIndex } from './geometry';
import { cssColor, fibOn, type Pt, type Shape } from './model';

export interface XY {
  x: number;
  y: number;
}

/** 지금 화면의 좌표 변환 묶음 */
export interface Viewport {
  /** 캔들 칸(가격축 왼쪽) 폭 · 높이 */
  w: number;
  h: number;
  axisW: number;
  /** 시간축이 시작하는 y */
  timeY: number;
  /** 고르기 판정 폭(px). 터치는 넓게 */
  hitW: number;
  /** 핸들 잡히는 반지름 */
  handleR: number;
  ix: TimeIndex;
  x(t: string): number | null;
  y(p: number): number | null;
  L(x: number): number;
  P(y: number): number;
  toPt(x: number, y: number, snap: boolean): Pt | null;
}

export type Part = 'body' | number | 'width';
export type DownFn = (e: React.PointerEvent, s: Shape, part: Part) => void;

const dashOf = (dash: string, w: number) =>
  dash === 'dash' ? `${w * 3} ${w * 2.2}` : dash === 'dot' ? `${Math.max(1, w * 0.4)} ${w * 2}` : undefined;
export const fillOf = (s: Shape) => (typeof s.fill === 'number' ? s.fill : s.fill ? 0.08 : 0);
const LABEL_BG = 'var(--s3)';
const nfPct = (v: number) => `${signed(v)}%`;

/** 글 너비 어림(11~12px 한글·숫자 섞임). 라벨 바탕 크기에만 쓴다. */
const textW = (t: string, size = 11) => [...t].reduce((w, ch) => w + (/[가-힣]/.test(ch) ? size * 0.95 : size * 0.58), 0);

function Pill({ x, y, text, color, anchor = 'start', fg, max }: { x: number; y: number; text: string; color?: string; anchor?: 'start' | 'end' | 'middle'; fg?: string; max: number }) {
  const w = textW(text) + 12;
  const at = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
  // 그림 영역 밖으로 잘리지 않게 안쪽으로 붙인다
  const left = Math.max(2, Math.min(at, max - w - 2));
  return (
    <g pointerEvents="none">
      <rect x={left} y={y - 10} width={w} height={20} rx={5} fill={color ?? LABEL_BG} fillOpacity={color ? 0.9 : 0.94} />
      <text x={left + w / 2} y={y + 4} textAnchor="middle" fontSize={11} fontWeight={600} fill={fg ?? 'var(--fg)'}>
        {text}
      </text>
    </g>
  );
}

function pts2(s: Shape, vp: Viewport): [XY, XY] | null {
  const a = s.pts[0];
  const b = s.pts[1] ?? s.pts[0];
  const x1 = vp.x(a.t);
  const y1 = vp.y(a.p);
  const x2 = vp.x(b.t);
  const y2 = vp.y(b.p);
  if (x1 === null || y1 === null || x2 === null || y2 === null) return null;
  return [
    { x: x1, y: y1 },
    { x: x2, y: y2 },
  ];
}

/** 추세선 정보 라벨 글. 같은 봉이면 봉당 값은 뺀다. */
export function trendInfoText(s: Shape, ix: TimeIndex) {
  const [a, b] = s.pts;
  const info = spanInfo(a, b, ix.idxOf(a.t), ix.idxOf(b.t));
  const per = info.perBar === null ? '' : ` · 봉당 ${signedWon(info.perBar)}원`;
  return `${signedWon(info.dp)}원 (${nfPct(info.pct)}) · ${Math.abs(info.bars)}봉${per}`;
}

export function measureText(s: Shape, ix: TimeIndex) {
  const [a, b] = s.pts;
  const info = spanInfo(a, b, ix.idxOf(a.t), ix.idxOf(b.t));
  return { up: info.dp >= 0, text: `${signedWon(info.dp)}원 (${nfPct(info.pct)}) · ${Math.abs(info.bars)}봉 · ${Math.abs(info.days)}일` };
}

/** 평행 채널의 두 선 끝점(기준선 a-b, 평행선 = +d) */
export function channelPts(s: Shape) {
  const d = s.d ?? 0;
  const [a, b] = s.pts;
  return { a, b, a2: { t: a.t, p: a.p + d }, b2: { t: b.t, p: b.p + d } };
}

interface ViewProps {
  s: Shape;
  vp: Viewport;
  selected: boolean;
  hovered: boolean;
  interactive: boolean;
  onDown?: DownFn;
  onHover?: (id: string | null) => void;
  onMenu?: (e: React.MouseEvent, s: Shape) => void;
  onEditText?: (s: Shape) => void;
}

function ShapeViewImpl({ s, vp, selected, hovered, interactive, onDown, onHover, onMenu, onEditText }: ViewProps) {
  const color = cssColor(s.style.color);
  const w = s.style.width + (hovered && !selected ? 1 : 0);
  const dash = dashOf(s.style.dash, s.style.width);
  const hit = interactive
    ? {
        onPointerDown: (e: React.PointerEvent) => onDown?.(e, s, 'body'),
        onPointerEnter: () => onHover?.(s.id),
        onPointerLeave: () => onHover?.(null),
        onContextMenu: (e: React.MouseEvent) => onMenu?.(e, s),
        style: { pointerEvents: 'auto' as const, cursor: s.locked ? 'default' : 'move', touchAction: 'none' as const },
      }
    : null;
  const hitLine = (a: XY, b: XY, key?: string) =>
    hit ? <line key={key} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth={vp.hitW} {...hit} /> : null;
  const line = (a: XY, b: XY, key?: string, extra?: { dash?: string; width?: number; color?: string; opacity?: number }) => (
    <g key={key}>
      <line
        x1={a.x}
        y1={a.y}
        x2={b.x}
        y2={b.y}
        stroke={extra?.color ?? color}
        strokeOpacity={extra?.opacity}
        strokeWidth={extra?.width ?? w}
        strokeDasharray={extra?.dash ?? dash}
        strokeLinecap="round"
      />
      {hitLine(a, b)}
    </g>
  );
  const showInfo = selected || hovered;

  switch (s.type) {
    case 'hline':
    case 'hray': {
      const y = vp.y(s.pts[0].p);
      if (y === null || y < -20 || y > vp.h + 20) return null;
      const x0 = s.type === 'hray' ? vp.x(s.pts[0].t) : 0;
      if (x0 === null || x0 > vp.w) return null;
      return (
        <g>
          {line({ x: Math.max(-10, x0), y }, { x: vp.w + 10, y })}
          {s.text && (
            <text
              x={Math.max(6, x0 + 6)}
              y={y - 5}
              fill={color}
              fontSize={11}
              pointerEvents="none"
              style={{ paintOrder: 'stroke', stroke: 'var(--s1)', strokeWidth: 3 }}
            >
              {s.text}
            </text>
          )}
        </g>
      );
    }
    case 'vline': {
      const x = vp.x(s.pts[0].t);
      if (x === null || x < -20 || x > vp.w + 20) return null;
      return line({ x, y: -10 }, { x, y: vp.h + 10 });
    }
    case 'rect':
    case 'measure': {
      const seg = pts2(s, vp);
      if (!seg) return null;
      const [a, b] = seg;
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const rw = Math.abs(a.x - b.x);
      const rh = Math.abs(a.y - b.y);
      if (x > vp.w || x + rw < 0 || y > vp.h || y + rh < 0) return null;
      if (s.type === 'rect') {
        const f = fillOf(s);
        return (
          <rect
            x={x}
            y={y}
            width={rw}
            height={rh}
            fill={f ? color : 'transparent'}
            fillOpacity={f}
            stroke={color}
            strokeWidth={w}
            strokeDasharray={dash}
            {...(hit ?? {})}
          />
        );
      }
      // 측정: 오르면 상승색, 내리면 하락색. 가운데 화살표와 라벨.
      const m = measureText(s, vp.ix);
      const c = m.up ? 'var(--up)' : 'var(--down)';
      const cx = (a.x + b.x) / 2;
      const ly = m.up ? y - 14 : y + rh + 14;
      return (
        <g>
          <rect x={x} y={y} width={rw} height={rh} fill={c} fillOpacity={0.14} {...(hit ?? {})} />
          <line x1={cx} y1={a.y} x2={cx} y2={b.y} stroke={c} strokeWidth={1.5} markerEnd={`url(#dw-arrow-${m.up ? 'up' : 'down'})`} pointerEvents="none" />
          <line x1={a.x} y1={(a.y + b.y) / 2} x2={b.x} y2={(a.y + b.y) / 2} stroke={c} strokeWidth={1} strokeOpacity={0.6} pointerEvents="none" />
          <Pill x={cx} y={Math.min(Math.max(ly, 12), vp.h - 12)} text={m.text} anchor="middle" color={c} fg="#ffffff" max={vp.w} />
        </g>
      );
    }
    case 'channel': {
      const { a, b, a2, b2 } = channelPts(s);
      const p = (q: Pt): XY | null => {
        const x = vp.x(q.t);
        const y = vp.y(q.p);
        return x === null || y === null ? null : { x, y };
      };
      const A = p(a);
      const B = p(b);
      const A2 = p(a2);
      const B2 = p(b2);
      if (!A || !B || !A2 || !B2) return null;
      const ext = A.x === B.x ? 'none' : (s.extend ?? 'none');
      const [e1, e2] = extendSeg(A, B, ext, vp.w, vp.h);
      const [f1, f2] = extendSeg(A2, B2, ext, vp.w, vp.h);
      const M1 = { x: (e1.x + f1.x) / 2, y: (e1.y + f1.y) / 2 };
      const M2 = { x: (e2.x + f2.x) / 2, y: (e2.y + f2.y) / 2 };
      const f = fillOf(s);
      return (
        <g>
          <polygon
            points={`${e1.x},${e1.y} ${e2.x},${e2.y} ${f2.x},${f2.y} ${f1.x},${f1.y}`}
            fill={f ? color : 'transparent'}
            fillOpacity={f}
            {...(hit && f ? hit : { pointerEvents: 'none' })}
          />
          {line(e1, e2, 'base')}
          {line(f1, f2, 'par')}
          {s.mid !== false && line(M1, M2, 'mid', { dash: '4 4', width: 1, opacity: 0.7 })}
        </g>
      );
    }
    case 'fib': {
      const seg = pts2(s, vp);
      if (!seg) return null;
      const [A, B] = seg;
      const [first, second] = s.reverse ? [s.pts[1], s.pts[0]] : [s.pts[0], s.pts[1]];
      const levels = fibOn(s).filter((l) => l.on);
      const prices = fibPrices(first.p, second.p, levels.map((l) => l.level));
      const x1 = Math.min(A.x, B.x);
      const x2 = s.extendRight ? vp.w + 10 : Math.max(A.x, B.x);
      if (x1 > vp.w || x2 < 0) return null;
      const rows = prices
        .map((r) => ({ ...r, color, y: vp.y(r.price) }))
        .filter((r): r is typeof r & { y: number } => r.y !== null);
      const f = fillOf(s);
      return (
        <g>
          {/* 대각선 기준선 */}
          <line x1={A.x} y1={A.y} x2={B.x} y2={B.y} stroke={color} strokeOpacity={0.5} strokeWidth={1} strokeDasharray="3 4" pointerEvents="none" />
          {f > 0 &&
            rows.slice(0, -1).map((r, i) => {
              const nx = rows[i + 1];
              return (
                <rect
                  key={`f${r.level}`}
                  x={x1}
                  y={Math.min(r.y, nx.y)}
                  width={x2 - x1}
                  height={Math.abs(r.y - nx.y)}
                  fill={nx.color}
                  // 한 색이라 띠를 번갈아 옅게 · 진하게
                  fillOpacity={i % 2 ? f * 0.5 : f}
                  pointerEvents="none"
                />
              );
            })}
          {rows.map((r) => (
            <g key={r.level}>
              {line({ x: x1, y: r.y }, { x: x2, y: r.y }, undefined, { color: r.color, width: Math.max(1, w - 1) })}
              <text
                x={x1 + 4}
                y={r.y - 4}
                fontSize={11}
                fill={r.color}
                pointerEvents="none"
                style={{ paintOrder: 'stroke', stroke: 'var(--s1)', strokeWidth: 3 }}
              >
                {r.level}
                {s.showPrice !== false ? ` (${won(r.price)})` : ''}
              </text>
            </g>
          ))}
        </g>
      );
    }
    case 'text': {
      const x = vp.x(s.pts[0].t);
      const y = vp.y(s.pts[0].p);
      if (x === null || y === null || x > vp.w || y < -40 || y > vp.h + 40) return null;
      const size = s.size ?? 14;
      const lines = (s.text ?? '').split('\n');
      const tw = Math.max(...lines.map((l) => textW(l, size))) + 12;
      const th = lines.length * size * 1.35 + 8;
      return (
        <g onDoubleClick={() => onEditText?.(s)}>
          <rect
            x={x}
            y={y}
            width={tw}
            height={th}
            rx={6}
            fill={s.bg ? color : 'transparent'}
            fillOpacity={s.bg ? 0.16 : 0}
            stroke={selected ? color : 'none'}
            strokeOpacity={0.5}
            strokeDasharray="3 3"
            {...(hit ?? {})}
          />
          {lines.map((l, i) => (
            <text
              key={i}
              x={x + 6}
              y={y + 4 + size + i * size * 1.35 - 2}
              fontSize={size}
              fontWeight={500}
              fill={color}
              pointerEvents="none"
              style={s.bg ? undefined : { paintOrder: 'stroke', stroke: 'var(--s1)', strokeWidth: 3 }}
            >
              {l}
            </text>
          ))}
        </g>
      );
    }
    case 'arrow': {
      const seg = pts2(s, vp);
      if (!seg) return null;
      const [a, b] = seg;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const hl = 8 + w * 2;
      const p1 = { x: b.x - hl * Math.cos(ang - 0.45), y: b.y - hl * Math.sin(ang - 0.45) };
      const p2 = { x: b.x - hl * Math.cos(ang + 0.45), y: b.y - hl * Math.sin(ang + 0.45) };
      return (
        <g>
          {line(a, b)}
          <polygon points={`${b.x},${b.y} ${p1.x},${p1.y} ${p2.x},${p2.y}`} fill={color} pointerEvents="none" />
        </g>
      );
    }
    case 'trend':
    default: {
      const seg = pts2(s, vp);
      if (!seg) return null;
      // 같은 봉 두 점(세로 선분)은 연장하지 않는다.
      const [a, b] = extendSeg(seg[0], seg[1], seg[0].x === seg[1].x ? 'none' : (s.extend ?? 'none'), vp.w, vp.h);
      if (Math.max(a.x, b.x) < -20 || Math.min(a.x, b.x) > vp.w + 20) return null;
      let label: ReactNode = null;
      if ((showInfo || s.info) && s.pts.length === 2) {
        const text = trendInfoText(s, vp.ix);
        const [, B] = seg;
        const rising = seg[1].y <= seg[0].y;
        // 선을 가리지 않게 오르는 선은 끝점 아래, 내리는 선은 끝점 위에 둔다.
        const ly = Math.min(Math.max(B.y + (rising ? 20 : -20), 12), vp.h - 12);
        const right = B.x + 10 + textW(text) + 12 < vp.w;
        label = <Pill x={right ? B.x + 10 : B.x - 10} y={ly} text={text} anchor={right ? 'start' : 'end'} max={vp.w} />;
      }
      return (
        <g>
          {line(a, b)}
          {label}
        </g>
      );
    }
  }
}

export const ShapeView = memo(ShapeViewImpl);

/** 고른 도형의 핸들 자리 */
export function handlePts(s: Shape, vp: Viewport): Array<XY & { part: Part }> {
  const out: Array<XY & { part: Part }> = [];
  const at = (q: Pt) => ({ x: q.t ? vp.x(q.t) : null, y: vp.y(q.p) });
  if (s.type === 'channel') {
    const { a, b, a2, b2 } = channelPts(s);
    [a, b].forEach((q, i) => {
      const c = at(q);
      if (c.x !== null && c.y !== null) out.push({ x: c.x, y: c.y, part: i });
    });
    const c1 = at(a2);
    const c2 = at(b2);
    if (c1.x !== null && c1.y !== null && c2.x !== null && c2.y !== null)
      out.push({ x: (c1.x + c2.x) / 2, y: (c1.y + c2.y) / 2, part: 'width' });
    return out;
  }
  if (s.type === 'rect' && s.pts.length === 2) {
    // 네 모서리: 0 · 1 은 저장된 두 점, 2 = (첫 점 날짜, 둘째 점 가격), 3 = (둘째 점 날짜, 첫 점 가격)
    const [p0, p1] = s.pts;
    [p0, p1, { t: p0.t, p: p1.p }, { t: p1.t, p: p0.p }].forEach((q, i) => {
      const c = at(q);
      if (c.x !== null && c.y !== null) out.push({ x: c.x, y: c.y, part: i });
    });
    return out;
  }
  s.pts.forEach((q, i) => {
    let { x, y } = at(q);
    if (s.type === 'hline' || x === null) x = Math.min(Math.max(x ?? vp.w / 2, 14), vp.w - 14);
    if (s.type === 'vline') y = vp.h / 2;
    if (x !== null && y !== null) out.push({ x, y, part: i });
  });
  return out;
}

export function Handles({ s, vp, onDown }: { s: Shape; vp: Viewport; onDown: DownFn }) {
  const pts = handlePts(s, vp);
  const color = cssColor(s.style.color);
  if (s.locked) {
    const p = pts[0];
    return p ? (
      <foreignObject x={p.x - 9} y={p.y - 22} width={18} height={18} pointerEvents="none">
        <span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-surface-3 text-fg">
          <Lock size={11} weight="bold" />
        </span>
      </foreignObject>
    ) : null;
  }
  return (
    <g>
      {pts.map((p) => (
        <g key={String(p.part)}>
          <circle cx={p.x} cy={p.y} r={vp.handleR > 12 ? 7 : 4.5} fill="var(--s0)" stroke={color} strokeWidth={2} pointerEvents="none" />
          <circle
            cx={p.x}
            cy={p.y}
            r={vp.handleR}
            fill="transparent"
            style={{ pointerEvents: 'auto', cursor: 'grab', touchAction: 'none' }}
            onPointerDown={(e) => onDown(e, s, p.part)}
          />
        </g>
      ))}
    </g>
  );
}

/** 가격축 · 시간축 라벨. 가로선 · 가로 광선은 늘(끌 수 있음), 나머지는 골랐을 때 끝점마다. */
export function AxisLabels({ s, vp, selected }: { s: Shape; vp: Viewport; selected: boolean }) {
  const always = (s.type === 'hline' || s.type === 'hray') && s.axisLabel !== false;
  if (!always && !selected) return null;
  if (s.type === 'text' && !selected) return null;
  const color = cssColor(s.style.color);
  const fg = s.style.color === 'fg' ? 'var(--s0)' : '#0b0b0d';
  const out: ReactNode[] = [];
  const seen = new Set<string>();
  const pts = s.type === 'channel' ? Object.values(channelPts(s)) : s.pts;
  const aw = Math.max(44, vp.axisW - 2);
  pts.forEach((q, i) => {
    if (s.type !== 'vline') {
      const y = vp.y(q.p);
      const k = `p${Math.round((y ?? 0) / 4)}`;
      if (y !== null && y >= 0 && y <= vp.h && !seen.has(k)) {
        seen.add(k);
        out.push(
          <g key={`p${i}`}>
            <rect x={vp.w + 1} y={y - 9} width={aw} height={18} rx={3} fill={color} />
            <text x={vp.w + 1 + aw / 2} y={y + 4} textAnchor="middle" fontSize={11} fontWeight={600} fill={fg}>
              {won(q.p)}
            </text>
          </g>,
        );
      }
    }
    if (s.type !== 'hline' && s.type !== 'hray' && selected && q.t) {
      const x = vp.x(q.t);
      const k = `t${Math.round((x ?? 0) / 8)}`;
      if (x !== null && x >= 0 && x <= vp.w && !seen.has(k)) {
        seen.add(k);
        out.push(
          <g key={`t${i}`}>
            <rect x={x - 38} y={vp.timeY + 2} width={76} height={18} rx={3} fill={color} />
            <text x={x} y={vp.timeY + 15} textAnchor="middle" fontSize={11} fontWeight={600} fill={fg}>
              {q.t.replace(/-/g, '.')}
            </text>
          </g>,
        );
      }
    }
  });
  return <g pointerEvents="none">{out}</g>;
}

/** 측정 · 화살표에 쓰는 화살촉 */
export function Markers() {
  return (
    <defs>
      {(['up', 'down'] as const).map((k) => (
        <marker key={k} id={`dw-arrow-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 10 5 0 10Z" fill={`var(--${k})`} />
        </marker>
      ))}
    </defs>
  );
}

/** 채널 셋째 점 → 폭(가격) */
export function channelWidth(a: Pt, b: Pt, c: Pt, ix: TimeIndex) {
  return c.p - priceOnLine(ix.idxOf(a.t), a.p, ix.idxOf(b.t), b.p, ix.idxOf(c.t));
}
