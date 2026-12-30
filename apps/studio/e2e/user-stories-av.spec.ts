import { test, expect, type Page } from '@playwright/test';
import { copyFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expectNoteSaved, persistedTargets } from './persisted-targets.js';
import { makeWav } from './wav.js';
import { chooseFolder } from './from-computer.js';
import { outputFolder } from './output-folder.js';
import { toNarrative, writeSection } from './narrative-page.js';

// Two seconds of black with silence, H.264 and AAC. Committed, so that no machine needs ffmpeg to run this.
// Made with ffmpeg 8.0.1:
//   ffmpeg -f lavfi -i color=c=black:s=320x240:d=2 -f lavfi -i anullsrc=r=8000:cl=mono \
//     -t 2 -c:v libx264 -pix_fmt yuv420p -c:a aac black-2s.mp4
// Not in fixtures/: import-baseline.spec.ts imports that whole folder as one with no media in it.
// `-t`, not `-shortest`: the silence never ends, and `-shortest` cuts it anywhere from 2 to 4 s.
const VIDEO_CLIP = fileURLToPath(new URL('./media/black-2s.mp4', import.meta.url));

function seconds(value: string): number {
  const [minutes, sec] = value.split(':').map(Number);
  return minutes * 60 + sec;
}

async function openAv(page: Page, kind: 'audio' | 'video', bytes?: Buffer) {
  const fixtureDir = outputFolder(kind);
  const wavPath = `${fixtureDir}/clip.wav`;
  if (kind === 'audio') writeFileSync(wavPath, bytes ?? makeWav(32_000));
  else if (bytes) writeFileSync(`${fixtureDir}/clip.mp4`, bytes);
  else copyFileSync(VIDEO_CLIP, `${fixtureDir}/clip.mp4`);
  await page.goto('/studio/');
  await page.getByRole('button', { name: /New exhibit/ }).first().click();
  await chooseFolder(page, fixtureDir);
  await page.getByRole('button', { name: /Create exhibit/ }).click();
  const label = /^1 clip\b/;
  await expect(page.getByRole('button', { name: label })).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: label }).click();
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible({ timeout: 15000 });
  if (kind === 'video') await expect(page.locator('video')).toHaveCount(1);
  else await expect(page.locator('video')).toHaveCount(0);
}

test('STU-ANN-013B audio range note saves and reopens', async ({ page }) => {
  await openAv(page, 'audio');
  await page.getByRole('button', { name: 'Mark start' }).click();
  await expect(page.getByText(/from 0:00/)).toBeVisible();
  await page.getByRole('button', { name: /Add note/ }).click();
  const editor = page.locator('.note-editor-region');
  await expect(editor).toBeVisible();
  await editor.locator('fieldset.time input').nth(1).fill('0:01');
  await editor.locator('fieldset.time input').nth(1).blur();
  await editor.getByRole('textbox').first().fill('Audio range note');
  await editor.getByRole('button', { name: 'Done' }).click();
  await expectNoteSaved(page, 'Audio range note');
  await page.reload();
  await expect(page.getByRole('list', { name: 'Notes on this item' })).toContainText('Audio range note');
  await page.getByRole('list', { name: 'Notes on this item' }).getByRole('button', { name: /^Audio range note/ }).click();
  const values = await page.locator('fieldset.time input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  const [start, end] = values.map(seconds);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(start).toBeLessThan(end);
  expect(end).toBeLessThanOrEqual(4);
  const notes = await persistedTargets(page);
  const selector = notes[0]?.target?.selector?.value;
  expect(selector).toMatch(/^t=\d+(\.\d+)?,\d+(\.\d+)?$/);
});

test('STU-ANN-013A/D audio seeks and plays, and takes a whole-recording note', async ({ page }) => {
  await openAv(page, 'audio');
  // Until the waveform is ready, a click on it seeks nothing.
  await expect(page.getByRole('button', { name: 'Play' })).toBeEnabled({ timeout: 15000 });
  const wave = await page.locator('.wave').boundingBox();
  if (!wave) throw new Error('audio waveform has no geometry');
  await page.mouse.click(wave.x + wave.width * 0.5, wave.y + wave.height * 0.5);
  await expect(page.locator('.clock')).not.toHaveText('0:00');
  await page.getByRole('button', { name: 'Play' }).click();
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('button', { name: 'Whole recording' }).click();
  const editor = page.locator('.note-editor-region');
  await expect(editor).toContainText('The whole recording');
  await editor.getByRole('textbox').first().fill('Whole audio persisted');
  await editor.getByRole('button', { name: 'Done' }).click();
  await expectNoteSaved(page, 'Whole audio persisted');
  await page.reload();
  const notes = await persistedTargets(page);
  expect(notes).toHaveLength(1); // the click on the waveform made none
  expect(JSON.stringify(notes[0].body)).toContain('Whole audio persisted');
  expect(notes[0]?.target?.selector).toBeUndefined();
});

test('STU-ANN-014A/B/C video plays, seeks on its timeline, and takes an interval and frame note', async ({ page }) => {
  await openAv(page, 'video');
  await page.getByRole('button', { name: 'Play' }).click();
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();

  const line = await page.getByRole('group', { name: 'Notes timeline' }).boundingBox();
  if (!line) throw new Error('video timeline has no geometry');
  // Not the middle: a click lands on a whole pixel, and half of this 2 s clip rounds down to 0:00.
  await page.mouse.click(line.x + line.width * .75, line.y + line.height * .5);
  await expect(page.locator('.clock')).toHaveText('0:01');

  await page.getByRole('button', { name: 'Mark start' }).click();
  const overlay = page.locator('.frame-overlay');
  const box = await overlay.boundingBox();
  if (!box) throw new Error('video frame overlay has no geometry');
  for (const button of ['middle', 'left'] as const) { // only the first button draws
    await page.mouse.move(box.x + box.width * .2, box.y + box.height * .2);
    await page.mouse.down({ button });
    await page.mouse.move(box.x + box.width * .7, box.y + box.height * .7, { steps: 5 });
    await page.mouse.up({ button });
  }
  const editor = page.locator('.note-editor-region'); // it opens by itself, as after a box on an image
  await expect(editor.getByRole('textbox').first()).toBeFocused();
  await editor.getByRole('textbox').first().fill('Video spatiotemporal note');
  await editor.getByRole('button', { name: 'Done' }).click();
  await expectNoteSaved(page, 'Video spatiotemporal note');
  await expect(page.getByRole('list', { name: 'Notes on this item' }).locator('.note-opt')).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole('list', { name: 'Notes on this item' })).toContainText('Video spatiotemporal note');
  const notes = await persistedTargets(page);
  const selector = notes[0]?.target?.selector?.value;
  expect(selector).toMatch(/^t=\d+(\.\d+)?,\d+(\.\d+)?&xywh=percent:/);
  const boxValues = selector?.match(/xywh=percent:([\d.]+),([\d.]+),([\d.]+),([\d.]+)/)?.slice(1).map(Number);
  expect(boxValues).toHaveLength(4);
  expect(boxValues?.[2]).toBeGreaterThan(0);
  expect(boxValues?.[3]).toBeGreaterThan(0);
  expect(boxValues?.[0]).toBeGreaterThanOrEqual(0);
  expect(boxValues?.[1]).toBeGreaterThanOrEqual(0);
  expect((boxValues?.[0] ?? 0) + (boxValues?.[2] ?? 0)).toBeLessThanOrEqual(100);
  expect((boxValues?.[1] ?? 0) + (boxValues?.[3] ?? 0)).toBeLessThanOrEqual(100);
});

const addCaptions = (page: Page, vtt: string) =>
  page.getByLabel(/Add captions/).setInputFiles({ name: 'talk.vtt', mimeType: 'text/vtt', buffer: Buffer.from(vtt) });
const OVERLAPPING = `WEBVTT

00:00.000 --> 00:00.040
Cough

00:00.050 --> 00:01.500
First voice

00:00.500 --> 00:02.000
Second voice

00:01.500 --> 00:02.000
First voice again
`;

for (const kind of ['audio', 'video'] as const) {
  test(`notes on ${kind} that overlap have a bar each, on a scale, and the selected one is marked`, async ({ page }) => {
    await openAv(page, kind);
    await expect(page.locator('.clock')).toHaveText('0:00');
    await expect(page.locator('.transport')).toContainText(kind === 'audio' ? '0:00 / 0:04' : '0:00 / 0:02');
    await addCaptions(page, OVERLAPPING);
    const bars = page.getByRole('group', { name: 'Notes timeline' }).getByRole('button');
    await expect(bars).toHaveCount(4);
    const boxes = await bars.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; }));
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
      expect(a.r <= b.l + 1 || b.r <= a.l + 1 || a.b <= b.t || b.b <= a.t, `bars overlap: ${JSON.stringify([a, b])}`).toBe(true);
    }
    await expect(page.locator('.scale')).toContainText('0:01');

    // The bar in the second row: in one row, the bar above it would take this click.
    await bars.nth(2).click();
    await expect(page.getByRole('button', { name: /^Second voice, 0:00 to 0:02/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.note-editor-region').getByRole('textbox').first()).toHaveValue('Second voice');
  });

  test(`a damaged ${kind} file says that it did not load, and offers no timed note`, async ({ page }) => {
    await openAv(page, kind, Buffer.from('not a recording'));
    const message = page.locator('main').getByRole('alert');
    await expect(message).toContainText('This recording did not load.');
    await expect(message).toContainText('damaged');
    await expect(page.locator('main')).not.toContainText('[');
    for (const name of [/^Play$/, /^Mark start$/, /^Add note/]) await expect(page.getByRole('button', { name })).toBeDisabled();
    await expect(page.getByRole('button', { name: /Whole recording/ })).toBeEnabled();
  });
}

test('a box on a video is measured against the picture, not the space beside it', async ({ page }) => {
  await openAv(page, 'video'); // the clip is 320 × 240
  await expect(page.getByRole('button', { name: 'Play' })).toBeEnabled();
  await expect.poll(async () => { const b = (await page.locator('.frame-overlay').boundingBox())!; return b.width / b.height; }).toBeCloseTo(320 / 240, 1);
});

test('a recording still plays when it is opened again and again from the overview', async ({ page }) => {
  await openAv(page, 'audio');
  await expect(page.getByRole('button', { name: 'Play' })).toBeEnabled();
  for (let i = 0; i < 2; i++) { // from the second time on, the waveform comes from the store
    await page.getByRole('link', { name: /^Items/ }).click();
    await page.getByRole('button', { name: /^1 clip\b/ }).click();
    await expect(page.getByRole('button', { name: 'Play' })).toBeEnabled();
  }
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
});

test('the moment of a section shows on the recording as soon as it is set', async ({ page }) => {
  await openAv(page, 'audio');
  await toNarrative(page);
  await writeSection(page, 'The first notes');
  await expect(page.getByRole('button', { name: 'Play' })).toBeEnabled();
  await expect(page.getByRole('button', { name: /Add note/ })).toHaveCount(0); // notes are made on the item's own page
  await page.getByRole('button', { name: 'Set the moment' }).click();
  const wave = (await page.locator('.wave').boundingBox())!;
  await page.mouse.move(wave.x + wave.width * 0.25, wave.y + wave.height / 2);
  await page.mouse.down();
  await page.mouse.move(wave.x + wave.width * 0.75, wave.y + wave.height / 2, { steps: 5 });
  await page.mouse.up();
  const band = page.locator('.stretch.section');
  await expect(band).toContainText('The first notes');
  await expect(page.getByText('Mark start')).toHaveCount(0);
  const shown = (await band.boundingBox())!;
  expect(shown.x).toBeCloseTo(wave.x + wave.width * 0.25, -1);
  expect(Math.abs(shown.width - wave.width * 0.5)).toBeLessThan(8); // wavesurfer starts a drawn region 5 px wide
});

const clock = (page: Page) => page.locator('.transport .clock');

test('a window that opens over a recording stops it, and leaves it stopped', async ({ page }) => {
  await openAv(page, 'audio', makeWav(8_000 * 60));
  for (const [name, close] of [['Preview', 'Escape'], ['Export…', 'Escape']] as const) {
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(clock(page)).not.toHaveText('0:00');
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 40_000 }); // the first one waits for the reader
    await expect(page.locator('.transport .play')).toHaveText('Play');
    await page.keyboard.press(close);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  }
});

for (const kind of ['audio', 'video'] as const) {
  test(`in the story, Play of ${kind} starts at the moment of the section and stops at its end`, async ({ page }) => {
    await openAv(page, kind, kind === 'audio' ? makeWav(8_000 * 8) : undefined); // 8 s of sound, 2 s of film
    await toNarrative(page);
    await writeSection(page, 'The middle');
    await page.getByRole('button', { name: 'Set the moment' }).click();
    await expect(page.getByRole('button', { name: 'Mark start' })).toBeEnabled();
    const scale = (await page.getByRole('slider', { name: 'Place in the recording' }).boundingBox())!;
    const goTo = (part: number) => page.mouse.click(scale.x + scale.width * part, scale.y + scale.height / 2);
    await goTo(0.51);
    await page.getByRole('button', { name: 'Mark start' }).click();
    await goTo(0.76);
    await page.getByRole('button', { name: /^Set the moment \(/ }).click();
    const [start, end] = kind === 'audio' ? ['0:04', '0:06'] : ['0:01', '0:01'];
    await expect(clock(page)).toHaveText(start);
    const play = page.locator('.transport .play');
    await play.click();
    await expect(play).toHaveText('Pause');
    await expect(play).toHaveText('Play');
    await expect(clock(page)).toHaveText(end);
    await writeSection(page, 'All of it'); // no moment: from the start
    await expect(clock(page)).toHaveText('0:00');
  });
}

const editorOf = (page: Page) => page.locator('.note-editor-region');
const selectors = async (page: Page) => (await persistedTargets(page)).map((n) => n.target?.selector?.value);

test('a film can be played after its section got a title and a text', async ({ page }) => {
  await openAv(page, 'video');
  await toNarrative(page);
  const play = page.getByRole('button', { name: 'Play' });
  await expect(play).toBeEnabled();
  await writeSection(page, 'The first page', 'It turns.');
  await page.waitForTimeout(500); // the section is stored meanwhile. The film is there already, so nothing says again that it loaded
  await expect(page.locator('.media-state')).toHaveCount(0);
  await expect(play).toBeEnabled();
});

test('every new note on a recording goes to the reading in use, and the player says which one that is', async ({ page }) => {
  await openAv(page, 'audio');
  await page.getByRole('button', { name: /NEW READING/i }).click();
  await page.getByRole('textbox', { name: 'New reading' }).fill('Oral history');
  await page.getByRole('dialog').getByRole('button', { name: /Add/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.markbar').getByRole('combobox', { name: 'New notes go to' }).locator('option:checked')).toHaveText('Oral history');

  await page.getByRole('button', { name: /Add note/ }).click();
  await editorOf(page).getByRole('textbox').first().fill('A moment');
  await editorOf(page).getByRole('button', { name: 'Done' }).click();
  await page.getByLabel('Add captions from a file').setInputFiles({ name: 'clip.vtt', mimeType: 'text/vtt', buffer: Buffer.from('WEBVTT\n\n00:00:00.500 --> 00:00:01.500\nHello there\n') });
  await expect(page.getByText('Added 1 note from your captions to “Oral history”.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Notes on this item' }).getByText(/Oral history/)).toHaveCount(2);
});

test('a wrong time is refused with a reason, and the note keeps its time', async ({ page }) => {
  await openAv(page, 'audio');
  await page.getByRole('button', { name: /Add note/ }).click();
  const start = editorOf(page).getByLabel('Start'), end = editorOf(page).getByLabel('End'), reason = editorOf(page).getByRole('alert');
  await end.fill('0:03.5');
  await end.press('Tab');
  await expect(end).toHaveValue('0:03');
  await start.fill('0:01');
  await start.press('Tab');
  await expect.poll(() => selectors(page)).toEqual(['t=1,3.5']);

  for (const [field, typed, kept, why] of [
    [end, 'abc', '0:03', /Type minutes and seconds, like 1:30\. The end is still 0:03\./],
    [end, '0:00', '0:03', /The end must be after the start/],
    [start, '0:04', '0:01', /change the end first\. The start is still 0:01\./],
  ] as const) {
    await field.fill(typed);
    await field.press('Tab');
    await expect(reason).toHaveText(why);
    await expect(field).toHaveValue(kept);
  }
  // Done takes a time that is still being typed, so it must not close over a refusal.
  await end.fill('soon');
  await editorOf(page).getByRole('button', { name: 'Done' }).click();
  await expect(reason).toHaveText(/The end is still 0:03/);
  await end.fill('0:02');
  await expect(end).toBeFocused();
  await editorOf(page).getByRole('button', { name: 'Done' }).click();
  await expect(editorOf(page)).toHaveCount(0);
  await expect.poll(() => selectors(page)).toEqual(['t=1,2']);
});

test('a video note keeps its box when its time changes, and its place is never asked for on an image', async ({ page }) => {
  await openAv(page, 'video');
  const frame = await page.locator('.frame-overlay').boundingBox();
  if (!frame) throw new Error('video frame overlay has no geometry');
  await page.mouse.move(frame.x + frame.width * .2, frame.y + frame.height * .2);
  await page.mouse.down();
  await page.mouse.move(frame.x + frame.width * .7, frame.y + frame.height * .7, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => selectors(page)).toEqual([expect.stringMatching(/^t=0,2(\.\d+)?&xywh=percent:/)]);
  const box = (await selectors(page))[0].split('&')[1];

  await editorOf(page).getByLabel('End').fill('0:01');
  await editorOf(page).getByLabel('End').press('Tab');
  await expect.poll(() => selectors(page)).toEqual([`t=0,1&${box}`]);

  await editorOf(page).getByRole('button', { name: 'Use the whole recording' }).click();
  await expect(editorOf(page).getByRole('button', { name: /Draw it again|Draw a place|Move or resize/ })).toHaveCount(0);
  await expect(editorOf(page).getByLabel('Start')).toHaveCount(0);
  await editorOf(page).getByRole('button', { name: 'Give it a time' }).click();
  await expect(editorOf(page).getByLabel('Start')).toBeFocused();
  await expect(page.getByText(/on the image/)).toHaveCount(0);
  await expect.poll(() => selectors(page)).toEqual([expect.stringMatching(/^t=0,2(\.\d+)?$/)]); // the clip lasts two seconds
});

test('a note at the end of a recording ends with it, and a time after the end is refused', async ({ page }) => {
  await openAv(page, 'audio'); // four seconds
  await expect(page.getByRole('button', { name: 'Play' })).toBeEnabled({ timeout: 15000 });
  const wave = (await page.locator('.wave').boundingBox())!;
  const seek = (part: number) => page.mouse.click(wave.x + wave.width * part, wave.y + wave.height / 2);
  const add = async (text: string) => {
    await page.getByRole('button', { name: /Add note/ }).click();
    await editorOf(page).getByRole('textbox').first().fill(text);
  };
  const times = async () => (await selectors(page)).map((v) => v.slice(2).split(',').map(Number));
  await seek(0.3);
  await expect(page.locator('.clock')).toHaveText('0:01');
  await add('Near the end');
  await expect.poll(async () => (await times())[0]?.[1]).toBe(4);

  const end = editorOf(page).getByLabel('End');
  await end.fill('0:05');
  await end.press('Tab');
  await expect(editorOf(page).getByRole('alert')).toHaveText('The recording ends at 0:04. The end is still 0:04.');
  await expect(end).toHaveValue('0:04');

  // Play to the very end: the note still covers a stretch that plays.
  await seek(0.9);
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.locator('.clock')).toHaveText('0:04');
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  await add('The last word');
  await expect.poll(times).toEqual([[expect.closeTo(1.2, 1), 4], [3, 4]]);
});

test('the ends of the open stretch can be pulled, and moved with the keys', async ({ page }) => {
  await openAv(page, 'audio', makeWav(8_000 * 10));
  await addCaptions(page, 'WEBVTT\n\n00:02.000 --> 00:04.000\nHello\n\n00:07.000 --> 00:08.000\nGoodbye\n');
  const wave = (await page.locator('.wave').boundingBox())!, y = wave.y + wave.height / 2;
  const x = (seconds: number) => wave.x + (wave.width * seconds) / 10;
  const pull = async (from: number, to: number) => {
    await page.mouse.move(x(from), y);
    await page.mouse.down();
    await page.mouse.move(x(to), y, { steps: 6 });
    await page.mouse.up();
  };
  const stored = async () => (await selectors(page)).filter((v) => !v?.startsWith('t=7'));
  const about = (start: number, end: number) => expect.poll(async () => {
    const [value = 't=', ...more] = await stored(), [a, b] = value.slice(2).split(',').map(Number) as [number, number];
    return more.length === 0 && Math.abs(a - start) < 0.15 && Math.abs(b - end) < 0.15 || value;
  }).toBe(true);
  const end = page.getByRole('slider', { name: 'End of the note' });
  await expect(end).toHaveCount(0);
  await page.getByRole('list', { name: 'Notes on this item' }).getByRole('button', { name: /^Hello/ }).click();
  await pull(4, 6);
  await about(2, 6);
  await expect(editorOf(page).locator('fieldset.time input').nth(1)).toHaveValue(/0:0[56]/);
  await pull(2, 1);
  await about(1, 6);
  await pull(6, 0.5); // past the start: it stops there
  await about(1, 1.1);
  await page.getByRole('button', { name: /^Undo/ }).click();
  await about(1, 6);
  await end.focus();
  await page.keyboard.press('ArrowRight');
  await about(1, 7);
  await page.mouse.move(x(7), y);
  await page.mouse.down();
  await page.mouse.move(x(9), y, { steps: 3 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(editorOf(page)).toBeVisible();
  await about(1, 7);
});

test('a box on a film can be moved, resized and drawn again', async ({ page }) => {
  await openAv(page, 'video');
  const overlay = page.locator('.frame-overlay'), form = editorOf(page);
  const drag = async (from: [number, number], to: [number, number]) => { // in percent of the picture
    const f = (await overlay.boundingBox())!, at = ([x, y]: [number, number]) => [f.x + (f.width * x) / 100, f.y + (f.height * y) / 100] as const;
    await page.mouse.move(...at(from));
    await page.mouse.down();
    await page.mouse.move(...at(to), { steps: 5 });
    await page.mouse.up();
  };
  const about = (...box: number[]) => expect.poll(async () => {
    const all = await selectors(page), is = all[0]?.match(/^t=0,2&xywh=percent:([\d.,]+)$/)?.[1]!.split(',').map(Number) ?? [];
    return all.length === 1 && is.length === 4 && is.every((n, i) => Math.abs(n - box[i]!) < 1.5) || all;
  }).toBe(true);
  await drag([20, 20], [60, 60]);
  await form.getByRole('textbox').first().fill('A door');
  await page.keyboard.press('Tab'); // the words are a step of their own
  await about(20, 20, 40, 40);
  await drag([60, 60], [80, 70]); // its corner
  await about(20, 20, 60, 50);
  await drag([20, 40], [30, 50]); // its line: all of it moves
  await about(30, 30, 60, 50);
  await page.getByRole('button', { name: /^Undo/ }).click();
  await about(20, 20, 60, 50);

  // The box is not on the picture at each time, so the way to it is in the form, as on a map.
  await form.getByRole('button', { name: 'Move or resize it' }).click();
  await expect(page.locator('.archie-outline-handle').first()).toBeFocused();
  await page.keyboard.press('Escape');

  await page.getByRole('list', { name: 'Notes on this item' }).getByRole('button', { name: /^A door/ }).click();
  await form.getByRole('button', { name: 'Draw it again' }).click();
  await expect(page.getByText('Draw a box on the video for “A door”.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Draw a box on the video for “A door”.')).toHaveCount(0);
  await form.getByRole('button', { name: 'Draw it again' }).click();
  await drag([40, 40], [50, 90]); // from inside the old one
  await about(40, 40, 10, 50);
  await expect(form.getByRole('textbox').first()).toHaveValue('A door');
});

test('a section that shows a box on a film says its time', async ({ page }) => {
  await openAv(page, 'video');
  await toNarrative(page);
  await writeSection(page, 'The door');
  await page.getByRole('button', { name: 'Set the moment' }).click();
  const f = (await page.locator('.frame-overlay').boundingBox())!;
  await page.mouse.move(f.x + f.width * 0.2, f.y + f.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(f.x + f.width * 0.6, f.y + f.height * 0.6, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole('group', { name: 'View and item' })).toContainText('0:00 – 0:02');
});

test('a shorter recording takes the place while the first one plays: the captions stay, and one past the end can be pulled back', async ({ page }) => {
  // Every player that ever sounded: the one of a recording is in no document.
  await page.addInitScript(() => {
    const all = ((window as any).players = [] as HTMLMediaElement[]), play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { all.push(this); return play.call(this); };
  });
  const sounding = () => page.evaluate(() => ((window as any).players as HTMLMediaElement[]).filter((el) => !el.paused).length);
  await openAv(page, 'audio', makeWav(8_000 * 10));
  await addCaptions(page, 'WEBVTT\n\n00:02.000 --> 00:04.000\nHello\n\n00:07.000 --> 00:08.000\nGoodbye\n');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(sounding).toBe(1);
  await page.getByLabel('Choose the new file').setInputFiles({ name: 'cut.wav', mimeType: 'audio/wav', buffer: makeWav(8_000 * 5) });
  const question = page.getByRole('alertdialog');
  await expect(question).toContainText(/1 .*after the end/);
  await question.getByRole('button', { name: /^Replace/ }).click();
  await expect(page.getByText(/^Replaced the file of/)).toBeVisible();
  await expect(page.locator('.time').filter({ hasText: '/' })).toContainText('/ 0:05');
  await expect.poll(sounding, 'the first one is silent').toBe(0);
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await expect.poll(async () => (await selectors(page)).sort()).toEqual(['t=2,4', 't=7,8']);

  await page.getByRole('list', { name: 'Notes on this item' }).getByRole('button', { name: /^Goodbye/ }).click();
  await expect(page.locator('.clock')).toHaveText('0:05');
  const wave = (await page.locator('.wave').boundingBox())!, edge = (await page.getByRole('slider', { name: 'End of the note' }).boundingBox())!, y = wave.y + wave.height / 2;
  await page.mouse.move(edge.x + edge.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(wave.x + wave.width * 0.9, y, { steps: 6 });
  await page.mouse.up();
  const goodbye = async () => (await selectors(page)).find((v) => v !== 't=2,4')!.slice(2).split(',').map(Number) as [number, number];
  await expect.poll(async () => (await goodbye())[1]).toBeCloseTo(5, 1); // its start came along, to just before the new end
  const [start, end] = await goodbye();
  expect(end - start, 'it covers a time').toBeGreaterThan(0.05);
});
