'use client';

/**
 * 속성 막대 · 우클릭 메뉴 · 도형 목록 · 단축키 도움말 · 글 입력창.
 * 바탕은 연한 채움(--s2/--s3)과 그림자만 쓰고 테두리를 두르지 않는다.
 */
import {
  Copy,
  Eye,
  EyeSlash,
  Lock,
  LockOpen,
  PencilSimple,
  Trash,
  X,
} from '@phosphor-icons/react/dist/ssr';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { won } from './geometry';
import { TOOL_ICON } from './icons';
import { FIB_LEVELS, PALETTE, cssColor, fibOn, shapeName, type Dash, type Extend, type Shape, type ToolId } from './model';

const SHADOW = 'shadow-[0_10px_28px_rgb(0_0_0/0.38)]';
export const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const modKey = () => (isMac() ? '⌘' : 'Ctrl');
export const altKey = () => (isMac() ? '⌥' : 'Alt');

export function Btn({
  label,
  on,
  disabled,
  onClick,
  children,
  wide,
}: {
  label: string;
  on?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className={`grid h-8 shrink-0 place-items-center whitespace-nowrap rounded-[6px] text-[12px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent-line)] disabled:opacity-35 max-md:h-11 ${
        wide ? 'px-2' : 'w-8 max-md:w-11'
      } ${on ? 'bg-accent-soft text-fg' : 'text-mute hover:bg-surface-2 hover:text-fg'}`}
    >
      {children}
    </button>
  );
}

const DASHES: Array<{ v: Dash; name: string; d?: string }> = [
  { v: 'solid', name: '실선' },
  { v: 'dash', name: '파선', d: '5 3' },
  { v: 'dot', name: '점선', d: '1.5 3' },
];
const EXT: Array<{ v: Extend; name: string }> = [
  { v: 'none', name: '연장 없음' },
  { v: 'right', name: '오른쪽 연장' },
  { v: 'both', name: '양쪽 연장' },
];
const FILLS = [
  { v: 0, name: '없음' },
  { v: 0.08, name: '옅게' },
  { v: 0.16, name: '보통' },
];

/** 고른 도형 하나의 속성 막대 */
export function PropsBar({
  s,
  top,
  onPatch,
  onStyle,
  onLock,
  onClone,
  onHide,
  onDelete,
  onEditText,
  docked,
}: {
  s: Shape;
  top: number;
  /** 모바일: 도구 막대 바로 위 가로 막대로 붙인다 */
  docked?: boolean;
  onPatch: (p: Partial<Shape>) => void;
  onStyle: (p: Partial<Shape['style']>) => void;
  onLock: () => void;
  onClone: () => void;
  onHide: () => void;
  onDelete: () => void;
  onEditText: () => void;
}) {
  const [pop, setPop] = useState<'color' | 'width' | 'fib' | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => setPop(null), [s.id]);
  useEffect(() => {
    if (!pop) return;
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setPop(null);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [pop]);
  const L = !!s.locked;
  const cycle = <T,>(list: Array<{ v: T }>, cur: T) => list[(list.findIndex((x) => x.v === cur) + 1) % list.length].v;
  const fill = typeof s.fill === 'number' ? s.fill : s.fill ? 0.08 : 0;

  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label={`${shapeName(s)} 속성`}
      className={
        docked
          ? 'relative z-30 flex w-full items-center gap-1 overflow-x-auto bg-surface-3 px-1 py-1 [scrollbar-width:none]'
          : `absolute left-1/2 z-30 flex max-w-[calc(100%-16px)] -translate-x-1/2 items-center gap-0.5 rounded-[var(--r-field)] bg-surface-3 p-0.5 ${SHADOW}`
      }
      style={docked ? undefined : { top }}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="shrink-0 px-2 text-[12px] font-semibold text-fg">{shapeName(s)}</span>
      {s.type !== 'measure' && (
        <div className="relative">
          <Btn label="색" disabled={L} onClick={() => setPop(pop === 'color' ? null : 'color')}>
            <span className="h-3.5 w-3.5 rounded-full" style={{ background: cssColor(s.style.color) }} />
          </Btn>
          {pop === 'color' && (
            <div className={`absolute left-0 top-[calc(100%+6px)] z-40 max-md:fixed max-md:inset-x-2 max-md:bottom-2 max-md:top-auto max-md:w-auto grid w-[164px] grid-cols-4 gap-1 rounded-[var(--r-field)] bg-surface-3 p-2 ${SHADOW}`} role="listbox" aria-label="색">
              {PALETTE.map((p) => (
                <button
                  key={p.c}
                  type="button"
                  role="option"
                  aria-selected={s.style.color === p.c}
                  aria-label={p.name}
                  title={p.name}
                  onClick={() => {
                    onStyle({ color: p.c });
                    setPop(null);
                  }}
                  className={`grid h-8 w-8 place-items-center rounded-full ${s.style.color === p.c ? 'bg-accent-soft' : 'hover:bg-surface-2'}`}
                >
                  <span className="h-4 w-4 rounded-full" style={{ background: cssColor(p.c) }} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {s.type !== 'measure' && s.type !== 'text' && (
        <div className="relative">
          <Btn label={`두께 ${s.style.width}px · 선 종류 ${DASHES.find((d) => d.v === s.style.dash)?.name}`} disabled={L} wide onClick={() => setPop(pop === 'width' ? null : 'width')}>
            <svg width="26" height="14" aria-hidden>
              <line x1="2" y1="7" x2="24" y2="7" stroke="currentColor" strokeWidth={s.style.width} strokeDasharray={DASHES.find((d) => d.v === s.style.dash)?.d} />
            </svg>
          </Btn>
          {pop === 'width' && (
            <div className={`absolute left-0 top-[calc(100%+6px)] z-40 max-md:fixed max-md:inset-x-2 max-md:bottom-2 max-md:top-auto max-md:w-auto w-[176px] rounded-[var(--r-field)] bg-surface-3 p-2 ${SHADOW}`}>
              <p className="px-1 pb-1 text-[11px] text-faint">두께</p>
              <div className="flex gap-1">
                {[1, 2, 3, 4].map((wv) => (
                  <Btn key={wv} label={`${wv}px`} on={s.style.width === wv} onClick={() => onStyle({ width: wv })}>
                    <span className="w-4 rounded-full bg-current" style={{ height: wv }} />
                  </Btn>
                ))}
              </div>
              <p className="px-1 pb-1 pt-2 text-[11px] text-faint">선 종류</p>
              <div className="flex gap-1">
                {DASHES.map((d) => (
                  <Btn key={d.v} label={d.name} on={s.style.dash === d.v} onClick={() => onStyle({ dash: d.v })}>
                    <svg width="20" height="6" aria-hidden>
                      <line x1="1" y1="3" x2="19" y2="3" stroke="currentColor" strokeWidth={2} strokeDasharray={d.d} />
                    </svg>
                  </Btn>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {(s.type === 'trend' || s.type === 'channel') && (
        <Btn label={EXT.find((e) => e.v === (s.extend ?? 'none'))!.name} wide disabled={L} on={(s.extend ?? 'none') !== 'none'} onClick={() => onPatch({ extend: cycle(EXT, s.extend ?? 'none') })}>
          {EXT.find((e) => e.v === (s.extend ?? 'none'))!.name}
        </Btn>
      )}
      {s.type === 'trend' && (
        <Btn label="정보 라벨 늘 보이기" wide disabled={L} on={!!s.info} onClick={() => onPatch({ info: !s.info })}>
          정보
        </Btn>
      )}
      {(s.type === 'hline' || s.type === 'hray') && (
        <>
          <PriceInput s={s} disabled={L} onPrice={(p) => onPatch({ pts: [{ ...s.pts[0], p }] })} />
          <Btn label="이름 고치기" disabled={L} onClick={onEditText}>
            <PencilSimple size={16} />
          </Btn>
          <Btn label="가격축 라벨" wide disabled={L} on={s.axisLabel !== false} onClick={() => onPatch({ axisLabel: s.axisLabel === false })}>
            축 라벨
          </Btn>
        </>
      )}
      {(s.type === 'rect' || s.type === 'channel' || s.type === 'fib') && (
        <Btn label={`채움: ${FILLS.find((f) => f.v === fill)?.name ?? ''}`} wide disabled={L} on={fill > 0} onClick={() => onPatch({ fill: cycle(FILLS, fill) })}>
          {fill > 0 ? `채움 ${FILLS.find((f) => f.v === fill)?.name ?? ''}` : '채움'}
        </Btn>
      )}
      {s.type === 'channel' && (
        <Btn label="가운데 선" wide disabled={L} on={s.mid !== false} onClick={() => onPatch({ mid: s.mid === false })}>
          가운데 선
        </Btn>
      )}
      {s.type === 'fib' && (
        <>
          <div className="relative">
            <Btn label="수준 고르기" wide disabled={L} onClick={() => setPop(pop === 'fib' ? null : 'fib')}>
              수준
            </Btn>
            {pop === 'fib' && (
              <div className={`absolute left-0 top-[calc(100%+6px)] z-40 max-md:fixed max-md:inset-x-2 max-md:bottom-2 max-md:top-auto max-md:w-auto w-[150px] rounded-[var(--r-field)] bg-surface-3 p-1.5 ${SHADOW}`}>
                {fibOn(s).map((l) => (
                  <label key={l.level} className="flex cursor-pointer items-center gap-2 rounded-[6px] px-1.5 py-1 text-[12px] text-mute hover:bg-surface-2">
                    <input
                      type="checkbox"
                      checked={l.on}
                      onChange={() =>
                        onPatch({ levels: fibOn(s).map((x) => ({ v: x.level, on: x.level === l.level ? !x.on : x.on })) })
                      }
                    />
                    <span className="h-2 w-2 rounded-full" style={{ background: cssColor(s.style.color) }} />
                    <span className="num">{l.level}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
          <Btn label="뒤집기" wide disabled={L} on={!!s.reverse} onClick={() => onPatch({ reverse: !s.reverse })}>
            뒤집기
          </Btn>
          <Btn label="오른쪽 연장" wide disabled={L} on={!!s.extendRight} onClick={() => onPatch({ extendRight: !s.extendRight })}>
            연장
          </Btn>
          <Btn label="가격 표시" wide disabled={L} on={s.showPrice !== false} onClick={() => onPatch({ showPrice: s.showPrice === false })}>
            가격
          </Btn>
        </>
      )}
      {s.type === 'text' && (
        <>
          <Btn label="글 고치기" disabled={L} onClick={onEditText}>
            <PencilSimple size={16} />
          </Btn>
          <Btn label={`글자 크기 ${s.size ?? 14}`} wide disabled={L} onClick={() => onPatch({ size: s.size === 12 ? 14 : s.size === 16 ? 12 : 16 })}>
            {s.size ?? 14}px
          </Btn>
          <Btn label="바탕 채움" wide disabled={L} on={!!s.bg} onClick={() => onPatch({ bg: !s.bg })}>
            바탕
          </Btn>
        </>
      )}

      <span className="mx-0.5 h-4 w-px shrink-0 bg-line" />
      <Btn label={L ? '잠금 풀기' : '잠그기'} on={L} onClick={onLock}>
        {L ? <Lock size={16} /> : <LockOpen size={16} />}
      </Btn>
      <Btn label="복제" onClick={onClone}>
        <Copy size={16} />
      </Btn>
      <Btn label="숨기기" onClick={onHide}>
        <EyeSlash size={16} />
      </Btn>
      <Btn label="삭제" disabled={L} onClick={onDelete}>
        <Trash size={16} />
      </Btn>
    </div>
  );
}

/** 가로선 가격 직접 입력 */
function PriceInput({ s, disabled, onPrice }: { s: Shape; disabled: boolean; onPrice: (p: number) => void }) {
  const fmt = (p: number) => won(Math.round(p));
  const [v, setV] = useState(fmt(s.pts[0].p));
  useEffect(() => setV(fmt(s.pts[0].p)), [s.pts]);
  const apply = () => {
    const p = Number(v.replace(/[^\d.]/g, ''));
    if (Number.isFinite(p) && p > 0) onPrice(p);
    else setV(fmt(s.pts[0].p));
  };
  return (
    <input
      aria-label="가격 입력(원)"
      inputMode="numeric"
      disabled={disabled}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={apply}
      onKeyDown={(e) => {
        // 한글 조합을 확정하는 Enter 는 넘긴다
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) apply();
        if (e.key === 'Escape') setV(fmt(s.pts[0].p));
        e.stopPropagation();
      }}
      className="num h-8 w-[92px] shrink-0 rounded-[6px] bg-surface-2 px-2 text-right text-[12px] text-fg outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-line)] max-md:h-11"
    />
  );
}

export interface MenuItem {
  label: string;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

/** 우클릭 · 길게 누르기 메뉴 */
export function ContextMenu({ x, y, items, onClose, sheet }: { x: number; y: number; items: MenuItem[]; onClose: () => void; sheet: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 메뉴 상자에 포커스(마우스로 열었을 때 첫 줄에 포커스 표시가 생기지 않게). 화살표 아래로 첫 줄부터.
    ref.current?.focus();
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [onClose]);
  return (
    <div
      ref={ref}
      role="menu"
      tabIndex={-1}
      className={`z-50 outline-none rounded-[var(--r-field)] bg-surface-3 p-1 ${SHADOW} ${sheet ? 'fixed inset-x-2 bottom-2' : 'absolute w-[200px]'}`}
      // 메뉴 상자 자체의 포커스 테두리는 끈다(전역 :focus-visible 규칙이 덧그림). 줄마다의 포커스는 바탕색으로 보인다.
      style={sheet ? { outline: 'none' } : { left: x, top: y, outline: 'none' }}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const list = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
        const i = list.indexOf(document.activeElement as HTMLButtonElement);
        list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus();
      }}
    >
      {items.map((it) => (
        <button
          key={it.label}
          type="button"
          role="menuitem"
          disabled={it.disabled}
          onClick={() => {
            onClose();
            it.onClick();
          }}
          className={`flex h-8 w-full items-center justify-between rounded-[6px] px-2.5 text-left text-[12.5px] outline-none hover:bg-surface-2 focus-visible:bg-surface-2 disabled:opacity-35 max-md:h-11 ${
            it.danger ? 'text-up' : 'text-fg'
          }`}
        >
          {it.label}
          {it.hint && !sheet && <span className="text-[11px] text-faint">{it.hint}</span>}
        </button>
      ))}
    </div>
  );
}

/** 도형 한 줄 요약 */
export function summary(s: Shape) {
  const d = (t: string) => (t ? t.slice(5).replace('-', '/') : '');
  if (s.type === 'hline' || s.type === 'hray') return `${s.text ? `${s.text} · ` : ''}${won(s.pts[0].p)}원`;
  if (s.type === 'vline') return d(s.pts[0].t);
  if (s.type === 'text') return (s.text ?? '').slice(0, 12);
  return s.pts.length > 1 ? `${d(s.pts[0].t)} → ${d(s.pts[1].t)}` : d(s.pts[0].t);
}

const TOOL_OF: Record<Shape['type'], ToolId> = {
  trend: 'trend',
  hline: 'hline',
  hray: 'hray',
  vline: 'vline',
  rect: 'rect',
  channel: 'channel',
  fib: 'fib',
  measure: 'measure',
  text: 'text',
  arrow: 'arrow',
};

export function ListPanel({
  shapes,
  unknownCount,
  sel,
  showAll,
  allLocked,
  onPick,
  onPatch,
  onDelete,
  onShowAll,
  onLockAll,
  onClear,
  onClose,
  sheet,
}: {
  shapes: Shape[];
  unknownCount: number;
  sel: string | null;
  showAll: boolean;
  allLocked: boolean;
  onPick: (s: Shape) => void;
  onPatch: (id: string, p: Partial<Shape>) => void;
  onDelete: (id: string) => void;
  onShowAll: () => void;
  onLockAll: () => void;
  onClear: () => void;
  onClose: () => void;
  sheet: boolean;
}) {
  return (
    <aside
      aria-label="도형 목록"
      className={`z-40 flex flex-col rounded-[var(--r-field)] bg-surface-2 ${SHADOW} ${
        sheet ? 'fixed inset-x-0 bottom-0 h-[60svh] rounded-b-none' : 'absolute bottom-2 right-2 top-2 w-[260px]'
      }`}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-1 px-2 pb-1 pt-2">
        <span className="flex-1 pl-1 text-[12.5px] font-semibold text-fg">도형 {shapes.length + unknownCount}개</span>
        <Btn label={showAll ? '모두 숨기기' : '모두 보이기'} on={!showAll} onClick={onShowAll}>
          {showAll ? <Eye size={16} /> : <EyeSlash size={16} />}
        </Btn>
        <Btn label={allLocked ? '모두 잠금 풀기' : '모두 잠금'} on={allLocked} disabled={shapes.length === 0} onClick={onLockAll}>
          {allLocked ? <Lock size={16} /> : <LockOpen size={16} />}
        </Btn>
        <Btn label="모두 지우기" disabled={shapes.length + unknownCount === 0} onClick={onClear}>
          <Trash size={16} />
        </Btn>
        <Btn label="목록 닫기" onClick={onClose}>
          <X size={16} />
        </Btn>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {shapes.length === 0 && <li className="px-2 py-6 text-center text-[12px] text-faint">아직 그린 도형이 없어요</li>}
        {[...shapes].reverse().map((s) => (
          <li key={s.id} className={`group flex items-center gap-1.5 rounded-[6px] pl-1.5 ${s.id === sel ? 'bg-accent-soft' : 'hover:bg-surface-3'}`}>
            <button type="button" onClick={() => onPick(s)} className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left" aria-label={`${shapeName(s)} ${summary(s)} 고르기`}>
              <span className="grid h-5 w-5 shrink-0 place-items-center" style={{ color: cssColor(s.style.color) }}>
                {TOOL_ICON[TOOL_OF[s.type]]}
              </span>
              <span className={`min-w-0 flex-1 truncate text-[12px] ${s.hidden ? 'text-faint' : 'text-fg'}`}>
                {shapeName(s)} <span className="num text-faint">{summary(s)}</span>
              </span>
            </button>
            <Btn label={s.hidden ? '보이기' : '숨기기'} on={!!s.hidden} onClick={() => onPatch(s.id, { hidden: !s.hidden })}>
              {s.hidden ? <EyeSlash size={15} /> : <Eye size={15} />}
            </Btn>
            <Btn label={s.locked ? '잠금 풀기' : '잠그기'} on={!!s.locked} onClick={() => onPatch(s.id, { locked: !s.locked })}>
              {s.locked ? <Lock size={15} /> : <LockOpen size={15} />}
            </Btn>
            <Btn label="삭제" disabled={s.locked} onClick={() => onDelete(s.id)}>
              <Trash size={15} />
            </Btn>
          </li>
        ))}
        {unknownCount > 0 && <li className="px-2 pt-2 text-[11.5px] text-faint">이 화면에서 못 보여 주는 도형 {unknownCount}개</li>}
      </ul>
    </aside>
  );
}

export function HelpPopover({ onClose }: { onClose: () => void }) {
  const M = modKey();
  const A = altKey();
  const rows: Array<[string, string]> = [
    ['Esc', '그리기 취소 · 메뉴 닫기 · 선택 풀기'],
    ['Delete · Backspace', '고른 도형 지우기'],
    [`${A}+T · ${A}+H · ${A}+J · ${A}+V`, '추세선 · 가로선 · 가로 광선 · 세로선'],
    [`${A}+Shift+R · ${A}+F · ${A}+M`, '사각형 · 피보나치 · 측정'],
    [`${M}+Z`, '되돌리기'],
    [isMac() ? '⌘+Shift+Z' : 'Ctrl+Y', '다시하기'],
    [`${M} 누른 채 끌기`, '복제해서 옮기기'],
    [`${M} 누른 채 찍기`, '자석 잠깐 반대로'],
    ['Shift 누른 채', '끌기는 한 방향만 · 그리기는 수평'],
    ['화살표', '고른 도형 옮기기(Shift 와 10배)'],
    ['?', '이 도움말'],
  ];
  return (
    <div
      role="dialog"
      aria-label="단축키"
      className={`absolute left-2 top-10 z-50 w-[380px] max-w-[calc(100%-16px)] rounded-[var(--r-field)] bg-surface-3 p-3 ${SHADOW}`}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="mb-2 flex items-center justify-between">
        <p className="text-[12.5px] font-semibold text-fg">단축키</p>
        <Btn label="닫기" onClick={onClose}>
          <X size={15} />
        </Btn>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[12px]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="num whitespace-nowrap text-fg">{k}</dt>
            <dd className="break-keep text-mute">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** 텍스트 · 가로선 이름 입력. Enter 확정 · Esc 취소 · Shift+Enter 줄바꿈(텍스트만). */
export function TextEditor({
  x,
  y,
  initial,
  max,
  multiline,
  onDone,
  onCancel,
}: {
  x: number;
  y: number;
  initial: string;
  max: number;
  multiline: boolean;
  onDone: (v: string) => void;
  onCancel: () => void;
}) {
  const [v, setV] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <div className={`absolute z-50 rounded-[var(--r-field)] bg-surface-3 p-1.5 ${SHADOW}`} style={{ left: x, top: y }} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
      <textarea
        ref={ref}
        aria-label={multiline ? '메모 글' : '선 이름'}
        value={v}
        maxLength={max}
        rows={multiline ? 2 : 1}
        onChange={(e) => setV(e.target.value.slice(0, max))}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onCancel();
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && !(multiline && e.shiftKey)) {
            e.preventDefault();
            onDone(v.trim());
          }
        }}
        onBlur={() => onDone(v.trim())}
        className="block w-[220px] resize-none rounded-[6px] bg-surface-2 px-2 py-1.5 text-[13px] text-fg outline-none"
      />
      <p className="num px-1 pt-1 text-right text-[10.5px] text-faint">
        {v.length}/{max} · Enter 확정 · Esc 취소
      </p>
    </div>
  );
}

export const FIB_DEFAULT = FIB_LEVELS;
