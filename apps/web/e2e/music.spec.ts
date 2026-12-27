import { expect, test, type Page } from '@playwright/test';

import type { Music, Player } from '../src/music/players.ts';
import { SCREENSHOT_DIR } from './fixtures.ts';

const COVER = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30"><rect width="30" height="30" fill="#b8407a"/><circle cx="20" cy="10" r="4" fill="#fff3d6"/></svg>`;
const player = (id: string, title: string, more: Partial<Player> = {}): Player => ({
  id,
  app: id,
  title,
  artist: 'The Samples',
  playing: false,
  can: { toggle: true, next: true, previous: true },
  cover: null,
  ...more,
});

/** Stands in for the app's server, whose own test plays music in a real browser (`scripts/music-check.ts`): the page hears `music` anew every moment. */
async function computerPlays(page: Page, music: Music) {
  const computer = { music, commands: [] as { player: string; action: string }[], asked: 0 };
  await page.route('**/music/cover/*', (route) => route.fulfill({ contentType: 'image/svg+xml', body: COVER }));
  await page.route('**/music/events', (route) => {
    computer.asked += 1;
    return route.fulfill({ contentType: 'text/event-stream', body: `retry: 50\ndata: ${JSON.stringify(computer.music)}\n\n` });
  });
  await page.route('**/music/command', (route) => {
    computer.commands.push(route.request().postDataJSON() as { player: string; action: string });
    return route.fulfill({ status: 204 });
  });
  return computer;
}

test('the top bar shows the song that plays on the computer and controls its player', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  const spotify = player('Spotify', 'A song with a title that is far too long for the top bar', { playing: true, cover: '/music/cover/a' });
  const computer = await computerPlays(page, { players: [], problem: null });
  await page.goto('/');
  const title = page.getByTestId('music-title');
  const toggle = page.getByTestId('music-toggle');
  const panel = page.getByTestId('music-panel');

  // Silence: a note that says what to do.
  await page.getByTestId('music-open').click();
  await expect(panel).toContainText('Nothing is playing');
  await expect(toggle).toHaveCount(0);
  await page.keyboard.press('Escape');

  computer.music = { players: [spotify], problem: null };
  await expect(title).toHaveText(spotify.title);
  await expect(page.getByTestId('music').locator('img')).toHaveJSProperty('complete', true);
  const [music, account] = await Promise.all([page.getByTestId('music').boundingBox(), page.getByTestId('oms-menu').boundingBox()]);
  expect(music!.width).toBeLessThan(290);
  expect(account!.x - (music!.x + music!.width)).toBeLessThan(12);

  await page.getByTestId('music-next').click();
  await page.getByTestId('music-previous').click();
  await expect(toggle).toHaveAccessibleName('Pause');
  await toggle.click();
  await expect.poll(() => computer.commands.map((c) => c.action)).toEqual(['next', 'previous', 'pause']);

  // Paused, and during an advert nothing can be skipped.
  computer.music = { players: [{ ...spotify, playing: false, can: { toggle: true, next: false, previous: false } }], problem: null };
  await expect(toggle).toHaveAccessibleName('Play');
  await expect(page.getByTestId('music-next')).toBeDisabled();
  await page.getByTestId('music-next').click({ force: true });
  await toggle.click();
  await expect.poll(() => computer.commands.slice(3)).toEqual([{ player: 'Spotify', action: 'play' }]);

  // A second player starts: it takes the place of the one that rests, and either can be picked.
  computer.music = { players: [{ ...spotify, playing: false }, player('Google Chrome', 'Second song', { playing: true })], problem: null };
  await expect(title).toHaveText('Second song');
  await page.getByTestId('music-open').click();
  await expect(page.getByTestId('music-player')).toHaveCount(2);
  await page.getByTestId('music-player').filter({ hasText: 'Spotify' }).click();
  await expect(title).toHaveText(spotify.title);
  await expect(page.getByTestId('music-app')).toHaveText('Spotify');
  await page.screenshot({ path: `${SCREENSHOT_DIR}/music-player.png` });
  // It stays the one that was picked.
  const asked = computer.asked;
  await expect.poll(() => computer.asked).toBeGreaterThan(asked + 2);
  await expect(title).toHaveText(spotify.title);

  // On a narrow window the cover and the buttons stay.
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(title).toBeHidden();
  await expect(toggle).toBeVisible();
});

test('the music player can be hidden, and then asks nothing', async ({ page }) => {
  const computer = await computerPlays(page, { players: [player('Spotify', 'Song', { playing: true })], problem: null });
  await page.goto('/');
  await page.getByTestId('music-open').click();
  await page.getByTestId('music-hide').click();
  await expect(page.getByTestId('music')).toHaveCount(0);
  await page.reload();
  const before = computer.asked;
  await page.getByTestId('data-menu').click();
  await expect(page.getByTestId('music-switch')).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('music')).toHaveCount(0);
  expect(computer.asked).toBe(before);
  await page.getByTestId('music-switch').click();
  await expect(page.getByTestId('music-title')).toHaveText('Song');
  await expect(page.getByTestId('music-panel')).toHaveCount(0);
});

test('the song goes when the app’s server stops, and comes back with it', async ({ page }) => {
  const computer = await computerPlays(page, { players: [player('Spotify', 'Song', { playing: true })], problem: null });
  await page.goto('/');
  await expect(page.getByTestId('music-title')).toHaveText('Song');
  let tries = 0;
  await page.route('**/music/events', (route) => {
    tries += 1;
    return tries > 150 ? route.fallback() : route.abort('connectionrefused');
  });
  await expect(page.getByTestId('music')).toHaveCount(0, { timeout: 8_000 });
  expect(tries).toBeGreaterThan(2);
  const asked = computer.asked;
  tries = 150;
  await expect(page.getByTestId('music-title')).toHaveText('Song', { timeout: 10_000 });
  expect(computer.asked).toBeGreaterThan(asked);
});

test('no music player where the computer does not say what it plays', async ({ page }) => {
  await page.route('**/music/events', (route) => route.fulfill({ status: 404, body: '' }));
  const refused = page.waitForResponse('**/music/events');
  await page.goto('/');
  await refused;
  await page.getByTestId('data-menu').click();
  await expect(page.getByTestId('shortcuts-button')).toBeVisible();
  await expect(page.getByTestId('music')).toHaveCount(0);
  await expect(page.getByTestId('music-switch')).toHaveCount(0);
});
