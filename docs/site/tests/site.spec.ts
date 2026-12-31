import { expect, test as base, type Page } from '@playwright/test';

// react-ui owns the family list and serves it at runtime, so a list change needs no
// site change. Check only this site's own entry and the link to React UI.
const projects = [
  ['wtree', 'https://filipgutica.github.io/wtree/'],
  ['React UI', 'https://filipgutica.github.io/react-ui/'],
] as const;
const test = base.extend<{ cleanPage: void }>({
  cleanPage: [
    async ({ context, page }, use) => {
      // The project menu asks react-ui's site for the family list on every load.
      await context.route('https://filipgutica.github.io/react-ui/projects.json', (route) =>
        route.fulfill({
          headers: { 'access-control-allow-origin': '*' },
          json: projects.map(([label, href]) => ({
            id: label.toLowerCase(),
            label,
            href,
            repository: href.replace('filipgutica.github.io', 'github.com/filipgutica'),
          })),
        }),
      );
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (
          message.type() === 'error' ||
          (/hydration/i.test(message.text()) && message.type() === 'warning')
        )
          errors.push(message.text());
      });
      page.on('response', (response) => {
        if (
          response.url().startsWith('http://127.0.0.1:4188/') &&
          response.status() >= 400
        )
          errors.push(`${response.status()} ${response.url()}`);
      });
      await use();
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

const load = async (page: Page, hash = '') => {
  await page.goto(`/wtree/${hash}`);
  // Astro removes the attribute once the page's component has hydrated.
  await expect(page.locator('astro-island')).not.toHaveAttribute('ssr');
  await expect(
    page.getByRole('tab', { name: 'Browse', exact: true }),
  ).toBeVisible();
};
const noOverflow = async (page: Page) => {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
};
const projectTrigger = (page: Page) =>
  page.getByLabel('Project: wtree', { exact: true });
const projectMenu = (page: Page) =>
  page.getByRole('navigation', { name: 'Projects' });
// The shared header lists the family only while its menu is open. Closing it
// afterwards keeps the dropdown from covering the local On this page toggle on narrow screens.
const checkProjectMenu = async (page: Page) => {
  const menu = projectMenu(page);
  await expect(menu).toBeHidden();
  await projectTrigger(page).click();
  await expect(menu).toBeVisible();
  for (const [label, href] of projects)
    await expect(
      menu.getByRole('link', { name: label, exact: true }),
    ).toHaveAttribute('href', href);
  await expect(menu.locator('[aria-current="page"]')).toHaveText('wtree');
  const box = await menu.boundingBox();
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? Infinity)).toBeLessThanOrEqual(
    await page.evaluate(() => innerWidth),
  );
  await projectTrigger(page).click();
  await expect(menu).toBeHidden();
};
const expectAtReadingTop = async (page: Page, id: string) => {
  await expect
    .poll(() =>
      page.locator(`#${id}`).evaluate((element) => {
        const inset =
          parseFloat(
            getComputedStyle(document.documentElement).scrollPaddingTop,
          ) || 0;
        return Math.abs(element.getBoundingClientRect().top - inset);
      }),
    )
    .toBeLessThan(2);
};
const expectAtAnchor = async (page: Page, id: string) => {
  await expect
    .poll(() =>
      page.locator(`#${id}`).evaluate((element) => {
        const inset =
          parseFloat(
            getComputedStyle(document.documentElement).scrollPaddingTop,
          ) || 0;
        const target = element.getBoundingClientRect().top + scrollY - inset;
        const destination = Math.max(
          0,
          Math.min(target, document.documentElement.scrollHeight - innerHeight),
        );
        return Math.abs(scrollY - destination);
      }),
    )
    .toBeLessThan(2);
};
const expectAtBottom = async (page: Page) => {
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollHeight - innerHeight - scrollY,
      ),
    )
    .toBeLessThan(2);
};
const traverseHistory = async ({
  page,
  delta,
  hash,
}: {
  page: Page;
  delta: -1 | 1;
  hash: string;
}) => {
  await page.evaluate(
    ({ delta, hash }) =>
      new Promise<void>((resolve) => {
        // The URL changes before native history scrolling has completed.
        const onScrollEnd = () => {
          if (location.hash !== hash) return;
          document.removeEventListener('scrollend', onScrollEnd);
          resolve();
        };
        document.addEventListener('scrollend', onScrollEnd);
        history.go(delta);
      }),
    { delta, hash },
  );
};

for (const width of [320, 390, 768, 801, 1280]) {
  test(`responsive layout and capture sizing at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    // Copy, header links, and other quiet actions are 32px on desktop and 44px at tablet width.
    const target = width <= 800 ? 44 : 32;
    await load(page);
    await noOverflow(page);
    const header = page.locator('.fg-site-header');
    await expect(projectTrigger(page)).toBeVisible();
    const heading = page.getByRole('heading', { level: 1 });
    // The exact h1 text is owned by no-js.spec.ts; this layout test needs only a visible heading.
    await expect(heading).toBeVisible();
    // The local On this page toggle sits below the shared header at <=800px, and the section
    // rail sits beside the intro on desktop.
    const introAnchor = page.locator(width <= 800 ? '.fg-site-rail' : '.fg-site-header');
    const anchorBox = await introAnchor.boundingBox();
    const headingBox = await heading.boundingBox();
    const introGap = (headingBox?.y ?? Infinity) - (anchorBox?.y ?? 0) - (anchorBox?.height ?? 0);
    expect(introGap).toBeGreaterThanOrEqual(0);
    expect(introGap).toBeLessThanOrEqual(width <= 800 ? 24 : 32);
    const siteLinks = header.getByRole('navigation', { name: 'Site links' });
    if (width <= 640) {
      // Phones keep one header row; the source fact and footer still reach both destinations.
      await expect(siteLinks).toBeHidden();
      const sourceLink = page.locator('.fg-site-facts').getByRole('link', { name: 'filipgutica/wtree' });
      await expect(sourceLink).toHaveAttribute('href', 'https://github.com/filipgutica/wtree');
      await sourceLink.scrollIntoViewIfNeeded();
      // The library expands the hit area beyond the text with a pseudo-element.
      expect(await sourceLink.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return [-21, 21].every((offset) => document.elementFromPoint(
          box.x + box.width / 2, box.y + box.height / 2 + offset,
        )?.closest('a') === element);
      })).toBe(true);
      await expect(page.locator('.fg-site-footer').getByRole('link', { name: 'Releases', exact: true })).toHaveAttribute(
        'href', 'https://github.com/filipgutica/wtree/releases',
      );
    } else {
      await expect(siteLinks.getByRole('link')).toHaveText(['GitHub', 'Releases']);
      await expect(siteLinks.getByRole('link', { name: 'GitHub', exact: true })).toHaveAttribute(
        'href', 'https://github.com/filipgutica/wtree',
      );
      await expect(siteLinks.getByRole('link', { name: 'Releases', exact: true })).toHaveAttribute(
        'href', 'https://github.com/filipgutica/wtree/releases',
      );
    }
    await expect(
      header.getByRole('button', { name: 'System theme', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    const documentationLink = page
      .getByRole('navigation', { name: 'Documentation' })
      .getByRole('link', { name: 'Full reference', exact: true });
    expect((await documentationLink.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

    const command = page.locator('#install .fg-code-block');
    const copy = command.getByRole('button', { name: 'Copy code' });
    const blockBox = await command.boundingBox();
    const codeBox = await command.locator('pre').boundingBox();
    const copyBox = await copy.boundingBox();
    // Phones wrap the command onto two lines. The code-block frame adds a 4px inset
    // and a 1px border above and below the code.
    expect(blockBox?.height ?? Infinity).toBeLessThanOrEqual(width <= 640 ? 74 : 60);
    expect(copyBox?.width ?? 0).toBeCloseTo(target, 0);
    expect(copyBox?.height ?? 0).toBeCloseTo(target, 0);
    expect(
      Math.abs(
        (codeBox?.y ?? 0) + (codeBox?.height ?? 0) / 2 -
          ((copyBox?.y ?? 0) + (copyBox?.height ?? 0) / 2),
      ),
    ).toBeLessThan(2);
    for (const block of await page.locator('#install .fg-code-block').all()) {
      const preBox = await block.locator('pre').boundingBox();
      const buttonBox = await block.getByRole('button', { name: 'Copy code' }).boundingBox();
      expect((preBox?.x ?? 0) + (preBox?.width ?? 0)).toBeLessThanOrEqual((buttonBox?.x ?? 0) + 1);
      expect(
        await block.locator('pre').evaluate((element) => element.scrollWidth <= element.clientWidth),
      ).toBe(true);
    }
    for (const copyButton of await page.locator('.fg-command-list__copy').all()) {
      const box = await copyButton.boundingBox();
      expect(box?.width ?? 0).toBeCloseTo(target, 0);
      expect(box?.height ?? 0).toBeCloseTo(target, 0);
    }
    await expect(page.locator('.fg-capture__figure:visible')).toHaveCount(1);
    const frame = page.locator('#frame-browse');
    const screen = frame.locator('.fg-capture__screen');
    if (width <= 390) {
      // Narrow captures keep readable type and scroll inside the plate.
      expect(await screen.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
      await expect(frame.locator('.term')).toHaveCSS('transform', 'none');
    } else {
      await expect
        .poll(() => frame.locator('.term').evaluate((element) =>
          element.getBoundingClientRect().width - (element.parentElement?.clientWidth ?? 0),
        ))
        .toBeLessThan(2);
    }
    await expect(frame.locator('.term')).toContainText('feat/usage-charts');
    await expect(frame.locator('.term')).toContainText('main');
    await checkProjectMenu(page);
    if (width <= 800)
      await page.getByRole('button', { name: /^On this page:/ }).click();
    await expect(
      page.getByRole('navigation', { name: 'On this page' }),
    ).toBeVisible();
    await noOverflow(page);
  });
}

test('native anchor navigation, history, and scroll selection stay independent', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await load(page);
  const sectionNav = page.getByRole('navigation', { name: 'On this page' });
  await sectionNav.getByRole('link', { name: 'Commands', exact: true }).click();
  await expect(page).toHaveURL(/#commands-title$/);
  await expectAtReadingTop(page, 'commands-title');
  await expect(
    sectionNav.getByRole('link', { name: 'Commands', exact: true }),
  ).toHaveAttribute('aria-current', 'location');
  const historyBeforeScroll = await page.evaluate(() => history.length);
  await page
    .locator('#keys-title')
    .evaluate((element) => element.scrollIntoView({ behavior: 'instant' }));
  await expect(
    sectionNav.getByRole('link', { name: 'Keys in wtree ui' }),
  ).toHaveAttribute('aria-current', 'location');
  await expect(page).toHaveURL(/#commands-title$/);
  expect(await page.evaluate(() => history.length)).toBe(historyBeforeScroll);
  await sectionNav.getByRole('link', { name: 'Safety and exit codes' }).click();
  await expect(page).toHaveURL(/#limits-title$/);
  await expectAtAnchor(page, 'limits-title');
  await traverseHistory({ page, delta: -1, hash: '#commands-title' });
  await expect(page).toHaveURL(/#commands-title$/);
  await traverseHistory({ page, delta: 1, hash: '#limits-title' });
  await expect(page).toHaveURL(/#limits-title$/);
  await expectAtAnchor(page, 'limits-title');
  await page
    .locator('#keys-title')
    .evaluate((element) => element.scrollIntoView({ behavior: 'instant' }));
  await expect(
    sectionNav.getByRole('link', { name: 'Keys in wtree ui' }),
  ).toHaveAttribute('aria-current', 'location');
  await page.evaluate(() =>
    window.scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: 'instant',
    }),
  );
  await expectAtBottom(page);
  await expect(
    sectionNav.getByRole('link', { name: 'Safety and exit codes' }),
  ).toHaveAttribute('aria-current', 'location');
});

test('initial deep links settle after all-capture SSR becomes tabs', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await load(page, '#keys-title');
  await expectAtReadingTop(page, 'keys-title');
  await expect(
    page
      .getByRole('navigation', { name: 'On this page' })
      .getByRole('link', { name: 'Keys in wtree ui' }),
  ).toHaveAttribute('aria-current', 'location');
});

test('the skip link scrolls back to the start of the content', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await load(page, '#keys-title');
  await expectAtAnchor(page, 'keys-title');
  await page.getByRole('link', { name: 'Skip to content' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#main$/);
  await expectAtAnchor(page, 'main');
});

test('capture deep links and hash history reveal the requested tab', async ({
  page,
}) => {
  await load(page, '#frame-select');
  await expect(page.getByRole('tab', { name: 'Select worktrees', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('#frame-select')).toBeVisible();
  await expect(page.locator('#frame-browse')).toBeHidden();
  await page.evaluate(() => {
    location.hash = '#frame-plan';
  });
  await expect(
    page.getByRole('tab', { name: 'Preview cleanup', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#frame-plan')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/#frame-select$/);
  await expect(page.getByRole('tab', { name: 'Select worktrees', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('library tabs support keyboard navigation and retained capture content', async ({
  page,
}) => {
  await load(page);
  await page.getByRole('tab', { name: 'Browse', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Select worktrees', exact: true })).toBeFocused();
  await expect(page.locator('#frame-select')).toBeVisible();
  await expect(page.locator('#frame-browse')).toBeHidden();
  await expect(page.locator('#frame-select .term')).toContainText('selected');
  await page.keyboard.press('End');
  await expect(
    page.getByRole('tab', { name: 'Preview cleanup', exact: true }),
  ).toBeFocused();
  await expect(page.locator('#frame-plan .term')).toContainText(
    'dry run. drop --dry-run to remove them.',
  );
  await expect(page.locator('#frame-select')).toBeHidden();
  await page.keyboard.press('Home');
  await expect(
    page.getByRole('tab', { name: 'Browse', exact: true }),
  ).toBeFocused();
});

test('capture full-size controls and desktop preview restore focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await load(page);
  const trigger = page.getByRole('button', { name: 'Expand Browse capture at full size', exact: true });
  await expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Browse capture', exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.term')).toContainText('wtree — demo-api');
  expect(
    await dialog
      .locator('.term')
      .evaluate((element) => getComputedStyle(element).transform),
  ).toBe('none');
  expect(
    await dialog
      .getByRole('region', { name: 'Browse capture' })
      .evaluate((element) => element.scrollWidth > element.clientWidth),
  ).toBe(true);
  await noOverflow(page);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
  for (const key of ['Enter', 'Space']) {
    await page.keyboard.press(key);
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(trigger).toBeFocused();
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator('#frame-browse .fg-capture__screen')).toHaveAttribute('data-fit', '');
  await page.locator('#frame-browse .fg-capture__preview').click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
});

test('drawer focus, dismissal, anchor destination, and desktop breakpoint', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await load(page);
  const trigger = page.getByRole('button', { name: /^On this page:/ });
  await trigger.click();
  const drawer = page.getByRole('dialog', { name: 'On this page' });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText('On this page', { exact: true }).filter({ visible: true })).toHaveCount(1);
  for (let index = 0; index < 14; index++) {
    await page.keyboard.press('Tab');
    expect(
      await drawer.evaluate(
        (element) => element.contains(document.activeElement) || !document.hasFocus(),
      ),
    ).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(drawer).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await drawer.getByRole('link', { name: 'Commands', exact: true }).click();
  await expect(drawer).not.toBeVisible();
  await expect(page.locator('#commands-title')).toBeFocused();
  await expect(page).toHaveURL(/#commands-title$/);
  await expectAtReadingTop(page, 'commands-title');
  await trigger.click();
  // The drawer is a <dialog>, and its backdrop is not an element.
  expect(
    await drawer.evaluate((element) => element.getBoundingClientRect().right),
  ).toBeLessThan(380);
  await page.mouse.click(380, 40);
  await expect(drawer).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.setViewportSize({ width: 801, height: 900 });
  await expect(drawer).not.toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'On this page' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: /^On this page:/ }),
  ).not.toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(trigger).toBeVisible();
  await noOverflow(page);
});

test('navigation focus survives both breakpoints without stealing content focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await load(page);
  const trigger = page.getByRole('button', { name: /^On this page:/ });
  const firstSectionLink = page
    .getByRole('navigation', { name: 'On this page' })
    .getByRole('link', { name: 'Install', exact: true });
  await trigger.focus();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(firstSectionLink).toBeFocused();
  await page
    .getByRole('navigation', { name: 'On this page' })
    .getByRole('link', { name: 'Commands', exact: true })
    .focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(page.getByRole('dialog', { name: 'On this page' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(firstSectionLink).toBeFocused();
  const copy = page
    .locator('#install')
    .getByRole('button', { name: 'Copy code' });
  await copy.focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(copy).toBeFocused();
});

test('library code copying and syntax tokens work', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await load(page);
  const install = page.locator('#install');
  await install.getByRole('button', { name: 'Copy code' }).click();
  await expect(install.getByRole('status')).toHaveText(
    'Code copied.',
  );
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    'brew install filipgutica/tap/wtree',
  );
  await expect
    .poll(() => install.locator('.fg-code-block__text > span[style]').count())
    .toBeGreaterThan(0);
  const commands = page.locator('section[aria-labelledby="commands-title"]');
  for (const row of await commands.locator('tbody tr').all()) {
    const command = await row.locator('code').first().innerText();
    await row.getByRole('button', { name: `Copy ${command}`, exact: true }).click();
    await expect(commands.getByRole('status')).toHaveText(`${command} copied.`);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(command);
  }
});

test('clipboard failure remains recoverable with readable code', async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error('Denied for regression check');
        },
      },
    }),
  );
  await load(page);
  const install = page.locator('#install');
  await install.getByRole('button', { name: 'Copy code' }).click();
  await expect(install.getByRole('status')).toHaveText(
    'Could not copy. Select the code to copy it.',
  );
  await expect(install.locator('pre code')).toHaveText(
    'brew install filipgutica/tap/wtree',
  );
  await expect(
    install.getByRole('button', { name: 'Copy code' }),
  ).toBeEnabled();
});

test('themes preserve saved choice, system changes, and cross-tab storage', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const picker = (target: Page) =>
    target.getByRole('group', { name: 'Color theme' });
  // System sets no attribute and the stylesheet follows the device, so check the
  // appearance that the page draws as well as the attribute.
  const expectTheme = async ({ choice, scheme }: { choice: 'light' | 'dark' | 'system'; scheme: 'light' | 'dark' }) => {
    const html = page.locator('html');
    if (choice === 'system') await expect(html).not.toHaveAttribute('data-theme');
    else await expect(html).toHaveAttribute('data-theme', choice);
    await expect(html).toHaveCSS('color-scheme', scheme);
    await expect(page.locator('body')).toHaveCSS(
      'background-color',
      scheme === 'dark' ? 'rgb(13, 16, 18)' : 'rgb(244, 245, 246)',
    );
  };
  await load(page);
  await picker(page).getByRole('button', { name: 'Dark theme', exact: true }).click();
  await expectTheme({ choice: 'dark', scheme: 'dark' });
  await expect(page.locator('html')).toHaveCSS('--color-project-dark', '#7fd083');
  expect(
    await page.evaluate(() => localStorage.getItem('tool-site-theme')),
  ).toBe('dark');
  await page.reload();
  await expect(picker(page).getByRole('button', { name: 'Dark theme', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await picker(page).getByRole('button', { name: 'Light theme', exact: true }).click();
  await expectTheme({ choice: 'light', scheme: 'light' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await picker(page).getByRole('button', { name: 'System theme', exact: true }).click();
  await expectTheme({ choice: 'system', scheme: 'dark' });
  await page.emulateMedia({ colorScheme: 'light' });
  await expectTheme({ choice: 'system', scheme: 'light' });
  const other = await context.newPage();
  await other.setViewportSize({ width: 1280, height: 900 });
  await load(other);
  await picker(other).getByRole('button', { name: 'Dark theme', exact: true }).click();
  await expectTheme({ choice: 'dark', scheme: 'dark' });
  await expect(picker(page).getByRole('button', { name: 'Dark theme', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await other.close();
});

test('reduced motion disables smooth anchor scrolling', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await load(page);
  expect(
    await page
      .locator('html')
      .evaluate((element) => getComputedStyle(element).scrollBehavior),
  ).toBe('auto');
  await expect(page.locator('.reveal-pending')).toHaveCount(0);
});

test('offscreen sections stay visible when motion preferences change', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await load(page);
  const commands = page.locator('section[aria-labelledby="commands-title"]');
  await expect(commands).toHaveCSS('opacity', '1');
  await expect(page.locator('.reveal-pending')).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(commands).toHaveCSS('opacity', '1');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(commands).toHaveCSS('opacity', '1');
});

test('shell wrapper example remains literal and copyable', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 1280, height: 900 });
  await load(page);
  const shell = page.locator('section[aria-labelledby="shell-title"]');
  const example = 'eval "$(wtree shell-init zsh)"';
  await expect(shell.locator('tbody tr').first().locator('code').first()).toHaveText(example);
  await page
    .getByRole('navigation', { name: 'On this page' })
    .getByRole('link', { name: 'Set up wt' })
    .click();
  await expect(page).toHaveURL(/#shell-title$/);
  await expectAtAnchor(page, 'shell-title');
  await shell.getByRole('button', { name: `Copy ${example}`, exact: true }).click();
  await expect(shell.getByRole('status')).toHaveText(
    `${example} copied.`,
  );
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    example,
  );
});

test('reference content keeps its reading order and safety caveats', async ({ page }) => {
  await load(page);
  // The page reads as a how-to (inspect, preview and remove, shell setup) before the reference.
  await expect(page.locator('main > section > h2')).toHaveText([
    'Inspect your worktrees', 'Preview a cleanup, then run it', 'Set up wt to change directory',
    'Commands', 'Keys in wtree ui', 'Safety and exit codes',
  ]);
  // The Commands table must not render empty; the copy-button test only iterates existing rows.
  await expect(page.locator('section[aria-labelledby="commands-title"] tbody tr')).not.toHaveCount(0);
  const keys = page.locator('section[aria-labelledby="keys-title"]');
  await expect(keys.getByRole('columnheader').first()).toHaveText('Key');
  await expect(keys.getByRole('button')).toHaveCount(0);
  // Safety rules a reader needs before removing anything must not drop out of the page.
  const caveats = page.locator('section[aria-labelledby="limits-title"]');
  for (const flag of ['--yes', '--dry-run', '--delete-branch', '--force', '--all', '--refresh'])
    await expect(caveats).toContainText(flag);
  await expect(caveats).toContainText('never removed, even with --force');
  await expect(caveats).toContainText('print the plan and exit 2');
  await expect(caveats).toContainText('instead of reporting no matches');
  await expect(caveats).toContainText('exits 3 and removes nothing');
  await expect(caveats).toContainText('Forced removal can discard uncommitted work');
});

test('shows each key as a keycap', async ({ page }) => {
  await load(page);
  const keys = page.locator('section[aria-labelledby="keys-title"] .fg-command-list__command');
  await expect(keys.locator('code')).toHaveCount(0);
  const rows = await keys.count();
  expect(rows).toBeGreaterThan(0);
  await expect(keys.locator('kbd')).toHaveCount(rows);
});

// A local copy of the button drifts from the library's raise, hover, and press.
test("actions with the button fill are library buttons", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  for (const route of ["/wtree/"]) {
    await page.goto(route);
    await page.waitForLoadState("networkidle");
    const strays = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement("span"));
      probe.style.background = "var(--color-accent)";
      const fill = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return [...document.querySelectorAll("a, button")]
        .filter(
          (element) =>
            getComputedStyle(element).backgroundColor === fill &&
            !element.closest(".fg-button"),
        )
        .map((element) => element.outerHTML.slice(0, 80));
    });
    expect(strays, route).toEqual([]);
  }
});
