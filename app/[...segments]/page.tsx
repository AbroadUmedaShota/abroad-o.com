import { SitePage, routes } from '../site-page';

export const dynamicParams = false;

export function generateStaticParams() {
  return routes.filter((route) => route !== '/').map((route) => ({
    segments: route.slice(1).split('/'),
  }));
}

export default async function Page({ params }: { params: Promise<{ segments: string[] }> }) {
  const { segments } = await params;
  return <SitePage route={`/${segments.join('/')}`} />;
}
