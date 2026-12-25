import { resolve } from 'node:path';
import type { Page } from '@playwright/test';

/** Vite's URL for this checkout's render-core source. Pass it into `page.evaluate` for a dynamic import. */
export const CORE_URL = `/studio/@fs${resolve(process.cwd(), '../../packages/render-core/src/index.ts')}`;

/** Body and target of every note stored for the exhibit in the page's hash, read from storage and not from the UI. */
export async function persistedTargets(page: Page): Promise<any[]> {
  return page.evaluate(async (coreUrl) => {
    const slug = location.hash.split('/')[1] ?? '';
    const store = await import('/studio/src/store.ts');
    const core = await import(/* @vite-ignore */ coreUrl);
    const dir = await store.openExhibitAnnotationsDir(slug);
    if (!dir) throw new Error(`annotation directory unavailable for ${slug}`);
    const session = await core.AnnotationSession.load(dir, 'verifier');
    return session.notes().map((n: any) => ({ body: n.body, target: n.target }));
  }, CORE_URL);
}
