// Checkly browser check: a visitor on heap's live app starts a new heap and opens Invite.
// It passes only if the join went live on the room server (Invite opens only after Supabase says
// this device is in), the invite link carries the new heap's code, the code tiles show the same
// code and the canvas holds a real QR code for that link. heap's look changes with each redesign, so the check
// finds things by their IDs and checks one short piece of wording only.
// No account, no photos, nothing stored: a fresh random heap nobody else is in.
const { test, expect } = require('@playwright/test');

const SITE = 'https://jtbinith.github.io/qodo-hack-2026/heap/';
// Part of the invite note. The temporary failing copy changes only this line.
const INVITE_NOTE = 'can join';

test('heap: a new heap can invite with a QR code', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(SITE);
  // Start a heap. The website scrolls its own layer, so click where the button is
  const start = page.locator('#herostart');
  await expect(start).toBeVisible({ timeout: 30000 });
  const box = await start.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);

  // The name step, then Start
  await expect(page.locator('#s-name')).toBeVisible({ timeout: 10000 });
  await page.locator('#yourname').fill('Checkly');
  await page.locator('#go').click();

  // Invite opens once the room server says this device is in (the app gives up at 30 s)
  const invite = page.locator('#invitebox');
  await expect(invite).toBeVisible({ timeout: 30000 });

  // The link is this page with the new heap's code, and the code tiles show the same code
  const link = await page.locator('#link').inputValue();
  const m = link.match(/^https:\/\/jtbinith\.github\.io\/qodo-hack-2026\/heap\/\?room=([ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10})&auto$/);
  expect(m, `invite link: ${link.replace(/room=[^&]*/, 'room=<code>')}`).not.toBeNull();
  const tiles = await page.locator('#invcode span').allTextContents();
  expect(tiles.join('')).toBe(m[1]);
  await expect(invite.locator('.warn')).toContainText(INVITE_NOTE);

  // The QR code: 8 px a module with a 4-module border, so the side is (n + 8) * 8 for a QR size
  // n = 21, 25, 29 ... The three corner squares are right and the dark share is a normal QR's
  // It must also hold this heap's link: the page's own QR generator (the one drawQr uses, same
  // settings) builds the code for #link and every module on the canvas has to match it
  const qr = await page.locator('#qr').evaluate((c, link) => {
    const CELL = 8, QUIET = 4, n = c.width / CELL - 2 * QUIET;
    const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const dark = (r, k) => px[(((QUIET + r) * CELL + 4) * c.width + (QUIET + k) * CELL + 4) * 4] < 128;
    const finder = (r0, k0) => dark(r0, k0) && dark(r0 + 6, k0 + 6) && !dark(r0 + 1, k0 + 1) && dark(r0 + 3, k0 + 3);
    let d = 0;
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (dark(r, k)) d++;
    const want = window.qrcode(0, 'M'); want.addData(link); want.make();
    let mismatched = want.getModuleCount() === n ? 0 : n * n;
    if (!mismatched) for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (want.isDark(r, k) !== dark(r, k)) mismatched++;
    return { w: c.width, h: c.height, n, finders: [finder(0, 0), finder(0, n - 7), finder(n - 7, 0)], darkShare: d / (n * n), mismatched };
  }, link);
  expect(qr.w).toBe(qr.h);
  expect(Number.isInteger(qr.n) && qr.n >= 21 && (qr.n - 21) % 4 === 0).toBe(true);
  expect(qr.finders).toEqual([true, true, true]);
  expect(qr.darkShare).toBeGreaterThan(0.3);
  expect(qr.darkShare).toBeLessThan(0.7);
  expect(qr.mismatched, 'QR modules that differ from the code for this heap\'s link').toBe(0);

  expect(errors).toEqual([]);
});
