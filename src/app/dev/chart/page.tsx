import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { notFound } from 'next/navigation';
import DevChart from './DevChart';

/**
 * 개발 전용 차트 화면(운영에서는 404). DB 없이 공개 시세 픽스처와
 * 브라우저 안 가짜 /api/drawings 로 드로잉 도구를 시험한다.
 */
export const dynamic = 'force-dynamic';

export default async function DevChartPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  const file = path.join(process.cwd(), 'docs/drawing-tools/fixtures/005930.json');
  const data = JSON.parse(await readFile(file, 'utf8'));
  return <DevChart data={data} />;
}
