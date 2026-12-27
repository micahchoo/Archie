import { resolve } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { readStored } from './stored-text.js';

/** Vite's URL for this checkout's render-core source. Pass it into `page.evaluate` for a dynamic import. */
export const CORE_URL = `/studio/@fs${resolve(process.cwd(), '../../packages/render-core/src/index.ts')}`;

/** Body, target and place of every note stored for the exhibit in the page's hash, read from storage and not from the UI. */
export async function persistedTargets(page: Page): Promise<any[]> {
  return readStored(() => page.evaluate(async (coreUrl) => {
    const slug = location.hash.split('/')[1] ?? '';
    const store = await import('/studio/src/store.ts');
    const core = await import(/* @vite-ignore */ coreUrl);
    const dir = await store.openExhibitAnnotationsDir(slug);
    if (!dir) throw new Error(`annotation directory unavailable for ${slug}`);
    const session = await core.AnnotationSession.load(dir, 'verifier');
    // A note can be stored before its text, and has no body then. null, so that a poll can stringify it.
    return session.notes().map((n: any) => ({ body: n.body ?? null, target: n.target, geo: n.geo }));
  }, CORE_URL));
}

/** Wait until the stored note log loads and holds `text`. Use this, not `expectStored`, when the test then
 *  reads or rewrites that log: the text can be on disk before the save that wrote it has ended. */
export async function expectNoteSaved(page: Page, text: string): Promise<void> {
  await expect.poll(async () => JSON.stringify(await persistedTargets(page)),
    { message: `no stored note holds ${text}`, intervals: [100], timeout: 15_000 }).toContain(text);
}
