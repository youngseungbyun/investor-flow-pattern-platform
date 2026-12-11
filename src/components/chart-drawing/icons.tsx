/**
 * 도구 아이콘. Phosphor 에 같은 뜻의 아이콘이 없는 선 도구만 단순 SVG 로 직접 그렸다.
 * 모두 20px 칸, 선 1.5px, currentColor.
 */
import {
  ArrowUpRight,
  Rectangle,
  Ruler,
  TextT,
} from '@phosphor-icons/react/dist/ssr';
import type { ReactNode } from 'react';
import type { ToolId } from './model';

const S = ({ children }: { children: ReactNode }) => (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden>
    {children}
  </svg>
);
const Dot = ({ x, y }: { x: number; y: number }) => <circle cx={x} cy={y} r="1.9" fill="currentColor" stroke="none" />;

export const TOOL_ICON: Record<ToolId, ReactNode> = {
  trend: (
    <S>
      <path d="M4 15 16 5" />
      <Dot x={4} y={15} />
      <Dot x={16} y={5} />
    </S>
  ),
  ray: (
    <S>
      <path d="M4 15 18 3.5" />
      <Dot x={4} y={15} />
      <Dot x={10} y={10} />
    </S>
  ),
  extended: (
    <S>
      <path d="M2 17 18 3.5" />
      <Dot x={7} y={12.8} />
      <Dot x={13} y={7.7} />
    </S>
  ),
  hline: (
    <S>
      <path d="M2 10h16" />
      <Dot x={10} y={10} />
    </S>
  ),
  hray: (
    <S>
      <path d="M5 10h13" />
      <Dot x={5} y={10} />
    </S>
  ),
  vline: (
    <S>
      <path d="M10 2v16" />
      <Dot x={10} y={10} />
    </S>
  ),
  channel: (
    <S>
      <path d="M3 12 15 4M5 17 17 9" />
      <Dot x={3} y={12} />
      <Dot x={15} y={4} />
    </S>
  ),
  fib: (
    <S>
      <path d="M3 4h14M3 8h14M3 11h14M3 16h14" strokeOpacity="0.9" />
      <path d="M5 16 15 4" strokeDasharray="1.5 2" />
    </S>
  ),
  rect: <Rectangle size={20} />,
  measure: <Ruler size={20} />,
  text: <TextT size={20} />,
  arrow: <ArrowUpRight size={20} />,
};
