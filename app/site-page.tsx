import { notFound } from 'next/navigation';
import documents from './site-content.generated.json';

const pages: Record<string, string> = documents;
export const routes = Object.keys(pages);

export function SitePage({ route }: { route: string }) {
  const body = pages[route];
  if (body === undefined) notFound();
  // The input is generated from the checked-in public templates at build time.
  return <div id="hp-site-content" dangerouslySetInnerHTML={{ __html: body }} />;
}
