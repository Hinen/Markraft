import { expect, test, type Page } from '@playwright/test';

async function openKoreanFile(page: Page) {
  await page.addInitScript(() => {
    Object.assign(window, {
      __encodingSaves: [],
      __TAURI_INTERNALS__: {
        invoke: async (command: string, args: any) => {
          if (command === 'take_pending') return [];
          if (command === 'check_document') return 'original';
          if (command === 'save_document') {
            (window as any).__encodingSaves.push(args.request);
            if (args.request.encoding === 'CP949' && args.request.text.includes('🦀'))
              throw 'CP949로 저장할 수 없는 문자가 있습니다. UTF-8로 저장하면 모든 문자를 유지할 수 있습니다.';
            return {
              ...args.request,
              path: '/notes/korean.txt',
              name: 'korean.txt',
              revision: 'saved',
            };
          }
          return null;
        },
      },
    });
  });
  await page.goto('/');
  await expect(page.locator('.welcome')).toBeVisible();
  await page.evaluate(async () => {
    const modulePath = '/src/tabs/tabStore.ts';
    const { tabs } = await import(modulePath);
    tabs.open({
      path: '/notes/korean.txt',
      name: 'korean.txt',
      text: '한글',
      encoding: 'CP949',
      lineEnding: 'CRLF',
      revision: 'original',
    });
  });
  await expect(page.locator('.statusbar')).toContainText('CP949');
}

test('saves Korean edits using the original CP949 encoding', async ({ page }) => {
  await openKoreanFile(page);
  await page.getByLabel('text source editor').locator('.cm-content').fill('한글 수정');
  await page.keyboard.press('Control+s');
  await expect(page.getByLabel('Unsaved changes')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__encodingSaves)).toMatchObject([
    { text: '한글 수정', encoding: 'CP949' },
  ]);
});

for (const convert of [false, true]) {
  test(`unrepresentable text: ${convert ? 'converts to UTF-8' : 'cancel keeps edits'}`, async ({
    page,
  }) => {
    await openKoreanFile(page);
    await page.getByLabel('text source editor').locator('.cm-content').fill('한글 🦀');
    await page.keyboard.press('Control+s');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Some characters cannot be saved as CP949.');
    await dialog
      .getByRole('button', { name: convert ? 'Save as UTF-8' : 'Cancel', exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.statusbar')).toContainText(convert ? 'UTF-8' : 'CP949');
    await expect(page.getByLabel('Unsaved changes')).toHaveCount(convert ? 0 : 1);
    await expect(page.getByLabel('text source editor').locator('.cm-content')).toHaveText(
      '한글 🦀',
    );
    const saves = await page.evaluate(() => (window as any).__encodingSaves);
    expect(saves.map((request: any) => request.encoding)).toEqual(
      convert ? ['CP949', 'UTF-8'] : ['CP949'],
    );
  });
}
