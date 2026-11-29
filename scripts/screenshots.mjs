// Plays scripted scenes in Microsoft Edge and saves screenshots, so changes can be checked
// without clicking through the game by hand.
//
//   npm run dev                      (in another terminal)
//   npm run shots -- trade           desktop screenshots of the trading scene
//   npm run shots -- trade --mobile  the same on a phone-sized screen (add --dark for dark mode)
//
// Pictures go to screenshots/<scene>[-mobile]/. Needs Microsoft Edge (installed on Windows).

import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';

const BASE_URL = process.env.DANGOPOLY_URL ?? 'http://localhost:5173/dangopoly/';
const [scene = 'trade', ...flags] = process.argv.slice(2);
const mobile = flags.includes('--mobile');
const dark = flags.includes('--dark');
const outDir = path.join('screenshots', `${scene}${mobile ? '-mobile' : ''}${dark ? '-dark' : ''}`);

/**
 * A browser tab can crash, most often when this computer runs low on memory (the online scene runs
 * several phones at once). Say so the moment it happens: otherwise the scene only stops 30 s later
 * on a click that can't happen, and the timeout looks like a bug in the game.
 */
function reportCrash(page, who) {
  page.on('crash', () =>
    console.error(
      `CRASH: ${who}'s browser tab crashed, so the steps after this will time out. Usually the computer ran low on memory: run the scene again. If it keeps crashing at the same step, look into the game.`,
    ),
  );
}

/** From the entry screen, through the hub and Dangopoly's menu, to one of its screens (e.g. /Chơi trên một máy/). */
async function openFromMenu(p, choice) {
  // Loading the same address again keeps the remembered screen, so start from a blank page.
  await p.goto('about:blank');
  await p.goto(BASE_URL);
  await p.getByRole('button', { name: /Vào chơi/ }).click();
  await p.locator('.hub-game', { hasText: 'Dangopoly' }).click();
  await p.getByRole('button', { name: choice }).click();
}

/** Starts the game from the setup form with the players in the listed order (no first-turn dice). */
async function startInListedOrder(p) {
  await p.getByRole('radio', { name: /Theo thứ tự trên/ }).click();
  await p.getByRole('button', { name: /Bắt đầu chơi/ }).click();
}

const scenes = {
  /** Checks the published site with real buttons only (no dev helpers there):
   *  DANGOPOLY_URL=https://danglayloi1.github.io/dangopoly/ npm run shots -- live */
  async live({ page, shot, click }) {
    const results = [];
    const check = (ok, what) => {
      results.push(ok);
      console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    };
    let errors = 0;
    page.on('pageerror', () => errors++);

    const response = await page.goto(BASE_URL);
    check(response?.ok(), `page loads (${response?.status()})`);
    check((await page.title()) === 'Sân nhởi Nghệ Tĩnh · Dangopoly', 'page title');
    const footer = await page.locator('footer').innerText();
    // The site should show the version in package.json, so a new release needs no change here.
    const { version } = JSON.parse(await readFile('package.json', 'utf8'));
    check(footer.includes(`v${version}`), `version v${version} on the start screen ("${footer}")`);
    for (const file of ['manifest.webmanifest', 'og-image.png', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'favicon.svg']) {
      const r = await page.request.get(new URL(file, BASE_URL).href);
      check(r.ok(), `${file} is served (${r.status()})`);
    }
    const ogImage = await page.locator('meta[property="og:image"]').getAttribute('content');
    check(ogImage === 'https://danglayloi1.github.io/dangopoly/og-image.png', 'link preview picture is set');
    await shot('entry-screen');

    // A short real game with the real buttons, through the hub.
    await click(/Vào chơi/);
    check((await page.locator('.hub-game').count()) >= 1, 'the hub lists the games');
    await shot('hub');
    await page.locator('.hub-game', { hasText: 'Dangopoly' }).click();
    await shot('menu');
    await click(/Chơi trên một máy/);
    const inputs = page.locator('.player-row input');
    await inputs.nth(0).fill('Đăng');
    await inputs.nth(1).fill('Lan');
    await click(/Bắt đầu chơi/);
    // Who goes first: the players roll (again after a tie) until one is highest, then start.
    for (let i = 0; i < 12 && !(await page.locator('.board').count()); i++) {
      await page.locator('.first-turn-actions .primary').click();
      await page.waitForTimeout(900);
    }
    check((await page.locator('.board').count()) === 1, 'dice decide who goes first, then the game starts');
    const order = ['Mua', 'Gieo', 'Trả', 'Nộp', 'Kết thúc', 'Bỏ qua'];
    for (let i = 0; i < 30; i++) {
      await page.waitForSelector('.board[data-busy="false"]', { timeout: 10_000 });
      const buttons = page.locator('.action-panel .action-buttons button');
      let clicked = false;
      for (const word of order) {
        const b = buttons.filter({ hasText: word }).first();
        if (await b.count()) {
          await b.click();
          clicked = true;
          break;
        }
      }
      if (!clicked) break;
    }
    await page.waitForSelector('.board[data-busy="false"]', { timeout: 10_000 });
    await shot('after-30-moves');
    const owned = await page.locator('.cell.owned').count();
    check(owned > 0, `players bought property (${owned} spaces owned)`);

    // Leaving keeps the game; the theme button works.
    await click(/Trang chủ/);
    await page.waitForSelector('.saved-card');
    check(true, 'Trang chủ shows the saved game');
    const before = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await page.getByRole('button', { name: /Giao diện/ }).click();
    await page.getByRole('button', { name: /Giao diện/ }).click(); // auto → light → dark
    const after = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    check(before !== after, 'theme button changes the colors');
    await shot('menu-dark-with-saved-game');

    // The tutorial starts.
    await click(/Hướng dẫn chơi/);
    await page.locator('.tutorial-bubble h2').waitFor();
    check(true, 'tutorial starts');
    await shot('tutorial');

    check(errors === 0, `no errors on the page (${errors})`);
    console.log(results.every(Boolean) ? 'ALL LIVE CHECKS PASSED' : 'SOME LIVE CHECKS FAILED');
  },

  /** In a browser that prefers dark: the theme button switches to light and dark, and is remembered. */
  async theme({ page, shot, startGame }) {
    const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const themeButton = page.getByRole('button', { name: /Giao diện/ }).first();
    await page.goto(BASE_URL);
    const auto = await bg();
    await shot('auto-follows-device');
    await themeButton.click(); // → light
    const light = await bg();
    await shot('light');
    await page.reload();
    const lightAfterReload = await bg();
    await startGame(['Đăng', 'Lan']);
    await shot('game-light');
    await themeButton.click(); // → dark
    const dark = await bg();
    await shot('game-dark');
    await themeButton.click(); // → Tết
    const tet = await bg();
    await shot('game-tet');
    await themeButton.click(); // → Chàm
    await shot('game-cham');
    await themeButton.click(); // → high contrast
    await shot('game-contrast');
    await themeButton.click(); // → auto again
    const backToAuto = await bg();
    console.log(`auto=${auto} light=${light} dark=${dark}`);
    // The --bg colors of the light and dark themes in src/styles.css
    const LIGHT = 'rgb(239, 228, 204)';
    const DARK = 'rgb(27, 21, 18)';
    const ok =
      auto === (dark ? (flags.includes('--dark') ? DARK : LIGHT) : LIGHT) &&
      light === LIGHT &&
      lightAfterReload === LIGHT &&
      dark === DARK &&
      tet === 'rgb(246, 226, 192)' &&
      backToAuto === auto;
    console.log(ok ? 'CHECK OK: theme switches, is remembered after reload, and goes back to auto' : 'CHECK FAILED: theme');
  },

  /** A look at every main screen (use --dark for dark mode), the winner screen, and a long random game. */
  async audit({ page, shot, startGame, setup, act, click }) {
    await page.goto(BASE_URL);
    await shot('entry');
    await click(/Vào chơi/);
    await shot('hub');
    await page.locator('.hub-game', { hasText: 'Dangopoly' }).click();
    await shot('menu');
    await click(/Chơi trên một máy/);
    await shot('setup');
    await page.goBack();
    await click(/Cài đặt/);
    await shot('settings');
    await page.goBack();
    await click(/Chơi online/);
    await shot('online');
    await startGame(['Đăng', 'Lan', 'Minh', 'Hoa']);
    await setup((game) => {
      const give = (owner, ...spaces) => {
        for (const s of spaces) game.ownership[s] = { owner, houses: 0, mortgaged: false };
      };
      give(0, 1, 3, 5, 12);
      give(1, 6, 8, 9, 15);
      give(2, 11, 13, 14, 16, 18);
      give(3, 37, 39, 25);
      game.ownership[1].houses = 2;
      game.ownership[3].houses = 2;
      game.ownership[6].houses = 5;
      game.ownership[8].houses = 5;
      game.ownership[9].houses = 5;
      game.ownership[16].mortgaged = true;
      game.players[2].inJail = true;
      game.players[2].position = 10;
      game.players[3].jailCards = ['chance'];
      game.decks.chance = game.decks.chance.filter((c) => c !== 10); // Hoa holds that jail card
      // a harmless card on top, so the turn always goes the same way ("Trúng mùa bưởi": collect 500k)
      game.decks.chance = [12, ...game.decks.chance.filter((c) => c !== 12)];
    });
    await act({ type: 'ROLL', dice: [2, 5] }); // Đăng → Cơ hội
    await shot('busy-board');
    await click(/Quản lý tài sản/);
    await shot('manage-dialog');
    await page.keyboard.press('Escape');
    await page.locator('.cell').nth(39).click();
    await shot('space-card');
    await page.keyboard.press('Escape');
    await click(/Giao dịch/);
    await shot('trade-dialog');
    await page.keyboard.press('Escape');

    await setup((game) => {
      for (const p of game.players.slice(1)) {
        p.bankrupt = true;
        p.cash = 0;
      }
      game.ownership = {};
      game.phase = { kind: 'gameOver', winner: 0 };
      game.endReason = 'lastStanding';
      game.log.push({ type: 'won', player: 0 });
    });
    // The summary opens by itself at the end; close it to see the board.
    await page.waitForSelector('dialog.summary-dialog');
    await shot('summary');
    await page.locator('dialog.summary-dialog').getByRole('button', { name: 'Đóng' }).click();
    await shot('winner');

    // A long game played at random through the real buttons, watching for errors.
    let errors = 0;
    page.on('pageerror', () => errors++);
    page.on('console', (m) => m.type() === 'error' && errors++);
    await click(/Chơi ván mới/);
    await click(/Chơi trên một máy/);
    const inputs = page.locator('.player-row input');
    await click(/Thêm người chơi/);
    for (const [i, name] of ['Đăng', 'Lan', 'Minh'].entries()) await inputs.nth(i).fill(name);
    await page.locator('.cash-field input').fill('5');
    await startInListedOrder(page);
    const order = ['Mua', 'Gieo', 'Trả', 'Nộp', 'Kết thúc', 'Tuyên bố', 'Bỏ qua'];
    let moves = 0;
    for (; moves < 400; moves++) {
      await page.waitForSelector('.board[data-busy="false"]', { timeout: 10_000 });
      const panel = page.locator('.action-panel');
      if (await panel.getByRole('button', { name: /Chơi ván mới/ }).count()) break;
      let clicked = false;
      for (const word of order) {
        const button = panel.locator('.action-buttons button', { hasText: word }).first();
        if (await button.count()) {
          await button.click();
          clicked = true;
          break;
        }
      }
      if (!clicked) break;
    }
    const finished = await page.locator('.winner-text').count();
    console.log(`Soak game: ${moves} moves, ${finished ? 'finished with a winner' : 'still going'}, ${errors} errors`);
    console.log(errors === 0 ? 'CHECK OK: no errors during the long game' : 'CHECK FAILED: errors during the long game');
    await shot('after-soak');
  },

  /** The whole tutorial, played with the real buttons (and one wrong click on purpose). */
  async tutorial({ page, shot, click }) {
    await openFromMenu(page, /Hướng dẫn chơi/);
    const bubble = page.locator('.tutorial-bubble');
    const step = (title) => bubble.locator('h2', { hasText: title }).waitFor({ timeout: 20_000 });
    const next = async () => {
      await bubble.getByRole('button', { name: /Tiếp/ }).waitFor({ timeout: 20_000 });
      await bubble.getByRole('button', { name: /Tiếp/ }).click();
    };
    const settle = () => page.waitForSelector('.board[data-busy="false"]', { timeout: 10_000 });
    const dialogButton = (dialog, name) => page.locator(`dialog.${dialog}`).getByRole('button', { name }).first();

    await step('Chào mừng');
    await shot('welcome');
    await next();

    await step('Gieo xúc xắc');
    await shot('roll-highlighted');
    await click(/Gieo xúc xắc/);
    await settle();

    await step('Mua đất');
    await click(/Bỏ qua/); // wrong on purpose: the tutorial should nudge, not skip
    await shot('wrong-click-nudge');
    await click(/^Mua/);

    await step('Giao dịch');
    await shot('trade-step');
    await click(/Giao dịch/);
    const dialog = page.locator('dialog.trade-dialog');
    await dialog.locator('.trade-side').nth(1).getByLabel(/Vườn bưởi Phúc Trạch/).check();
    await dialog.locator('.trade-side').nth(0).locator('.trade-cash input').fill('1tr');
    await shot('trade-dialog-with-hint');
    await click(/Gửi đề nghị cho Lan/);

    await step('Lan đồng ý');
    await next();

    await step('Xây nhà');
    await click(/Quản lý tài sản/);
    await shot('build-step-manage-open');
    await page.locator('dialog.manage-dialog [data-tutorial="build-3"]').click();
    await dialogButton('manage-dialog', 'Đóng').click();

    await step('Kết thúc lượt');
    await click(/Kết thúc lượt/);

    await step('Lượt của Lan');
    await bubble.getByRole('button', { name: /Tiếp/ }).waitFor({ timeout: 20_000 });
    await shot('lan-paid-rent');
    await next();

    await step('Lượt của bạn');
    await click(/Gieo xúc xắc/);
    await settle();
    await step('Thẻ Cơ hội');
    await shot('chance-card');
    await next();

    await step('Kết thúc lượt');
    await click(/Kết thúc lượt/);
    await step('Lượt của Lan');
    await next();

    await step('Lượt của bạn');
    await click(/Gieo xúc xắc/);
    await settle();
    await step('Vào nhà tạm giữ');
    await shot('jail');
    await next();

    await step('Kết thúc lượt');
    await click(/Kết thúc lượt/);
    await step('Lượt của Lan');
    await next();

    await step('Ra khỏi nhà tạm giữ');
    await shot('pay-fine-step');
    await click(/Nộp 500k/);

    await step('Tự do');
    await click(/Gieo xúc xắc/);
    await settle();
    await step('Mua thêm');
    await click(/^Mua/);

    await step('Cầm cố');
    await click(/Quản lý tài sản/);
    await page.locator('dialog.manage-dialog [data-tutorial="mortgage-14"]').click();
    await dialogButton('manage-dialog', 'Đóng').click();

    await step('sẵn sàng');
    await shot('done');
    await bubble.getByRole('button', { name: /Chơi tiếp ván này/ }).click();
    await page.waitForTimeout(200);
    const gone = (await page.locator('.tutorial-bubble').count()) === 0;
    console.log(gone ? 'CHECK OK: tutorial finished, normal game continues' : 'CHECK FAILED: hint still shown');
    await shot('after-tutorial');
  },

  /** Frames during a move (dice tumbling, token hopping, money floating), sounds, mute, reduced motion. */
  async motion({ page, shot, startGame, setup, act, sounds, click, browser }) {
    await startGame(['Đăng', 'Lan']);
    await setup((game) => {
      game.players[0].position = 34; // 34 + 8 → 2: passes Start, lands on Khí vận
      const collect = game.decks.community.find((c) => c === 1); // "Ngân hàng tính nhầm... Nhận 2tr"
      game.decks.community = [collect, ...game.decks.community.filter((c) => c !== collect)];
    });
    await act({ type: 'ROLL', dice: [3, 5] }, { wait: false });
    await shot('frame-1-dice-tumbling');
    await page.waitForTimeout(820);
    await shot('frame-2-token-hopping');
    await page.waitForSelector('.board[data-busy="false"]');
    await page.waitForTimeout(200);
    await shot('frame-3-arrived-card-and-money');
    console.log('Sounds for that move:', (await sounds()).join(', '));

    await act({ type: 'END_TURN' });
    await setup((game) => (game.players[1].position = 27));
    await act({ type: 'ROLL', dice: [1, 2] }, { wait: false }); // 27 → 30 → jail
    await page.waitForTimeout(1050);
    await shot('frame-4-jump-to-jail');
    await page.waitForSelector('.board[data-busy="false"]');

    const before = (await sounds()).length;
    await page.getByRole('button', { name: /Âm thanh/ }).click();
    await page.getByRole('button', { name: /Tắt âm thanh/ }).click();
    await shot('muted');
    await act({ type: 'END_TURN' });
    await act({ type: 'ROLL', dice: [1, 2] });
    const after = (await sounds()).length;
    console.log(after === before ? 'CHECK OK: no sounds while muted' : `CHECK FAILED: ${after - before} sounds while muted`);

    // A device set to "reduce motion": results appear at once, nothing waits.
    const calm = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
    const calmPage = await calm.newPage();
    await openFromMenu(calmPage, /Chơi trên một máy/);
    const inputs = calmPage.locator('.player-row input');
    await inputs.nth(0).fill('Đăng');
    await inputs.nth(1).fill('Lan');
    await startInListedOrder(calmPage);
    await calmPage.waitForSelector('.board');
    await calmPage.evaluate(() => window.__dangopoly.dispatch({ type: 'ROLL', dice: [1, 2] }));
    await calmPage.waitForTimeout(60);
    const busyNow = await calmPage.locator('.board[data-busy="true"]').count();
    console.log(busyNow === 0 ? 'CHECK OK: reduced motion shows the result at once' : 'CHECK FAILED: animated anyway');
    await calm.close();
    void click;
  },

  /** Play a little, close and reopen the page, continue; then a damaged save is ignored. */
  async save({ page, shot, startGame, act, click }) {
    await startGame(['Đăng', 'Lan', 'Minh']);
    await act({ type: 'ROLL', dice: [1, 2] }); // Đăng → Lò kẹo cu đơ
    await click(/^Mua/);
    await click(/Kết thúc lượt/);
    await act({ type: 'ROLL', dice: [2, 4] }); // Lan → Suối nước nóng Sơn Kim
    await click(/^Mua/);
    await shot('playing');
    const before = await page.evaluate(() => JSON.stringify(window.__dangopoly.getGame()));

    await page.reload(); // like closing the tab and opening the game again
    await page.waitForSelector('.saved-card');
    await shot('reopened-shows-saved-game');

    await click(/Chơi tiếp/);
    await page.waitForSelector('.board');
    await shot('continued');
    const after = await page.evaluate(() => JSON.stringify(window.__dangopoly.getGame()));
    console.log(after === before ? 'CHECK OK: the continued game is identical' : 'CHECK FAILED: game differs');

    // The ← Trang chủ button: back to the start screen, with the game kept.
    await click(/Trang chủ/);
    await page.waitForSelector('.saved-card');
    await shot('home-button-keeps-game');
    console.log('CHECK OK: ← Trang chủ shows the start screen with the game kept');
    await click(/Chơi tiếp/);
    await page.waitForSelector('.board');

    // The phone/browser back button does the same instead of leaving the site.
    await page.goBack();
    await page.waitForSelector('.saved-card', { timeout: 5_000 });
    const stillHere = page.url().startsWith(BASE_URL);
    console.log(stillHere ? 'CHECK OK: the back button returns to the start screen' : 'CHECK FAILED: back left the site');
    await click(/Chơi tiếp/);
    await page.waitForSelector('.board');
    const again = await page.evaluate(() => JSON.stringify(window.__dangopoly.getGame()));
    console.log(again === before ? 'CHECK OK: continuing after back gives the same game' : 'CHECK FAILED: game changed');

    // Discarding from the start screen removes the save.
    await click(/Trang chủ/);
    await page.waitForSelector('.saved-card');
    await click(/Bỏ ván này/); // confirm is accepted automatically
    const cardAfterDiscard = await page.locator('.saved-card').count();
    console.log(cardAfterDiscard === 0 ? 'CHECK OK: no saved game after "Bỏ ván này"' : 'CHECK FAILED: save still offered');

    await page.evaluate(() => localStorage.setItem('dangopoly.savedGame', '{"version":1,"game":{"players":"broken"'));
    await page.reload();
    await page.waitForSelector('.menu-choices');
    const ignored = (await page.locator('.saved-card').count()) === 0;
    console.log(ignored ? 'CHECK OK: damaged save ignored, setup works' : 'CHECK FAILED: damaged save shown');
    await shot('damaged-save-ignored');
  },

  /** Cards (a move card, a jail card), going to jail, the jail options, and trading a jail card. */
  async jail({ page, shot, startGame, setup, act, click }) {
    await startGame(['Đăng', 'Lan']);
    /** Puts the first card of `deck` whose effect matches on top of that deck. */
    const top = (deck, kind, extra = {}) =>
      page.evaluate(
        ({ deck, kind, extra }) => {
          const hook = window.__dangopoly;
          const index = hook.cards[deck].findIndex(
            (c) => c.effect.kind === kind && Object.entries(extra).every(([k, v]) => c.effect[k] === v),
          );
          const game = structuredClone(hook.getGame());
          game.decks[deck] = [index, ...game.decks[deck].filter((c) => c !== index)];
          hook.setGame(game);
        },
        { deck, kind, extra },
      );

    // Đăng draws "Đi xe khách": nearest transport is Lan's Cảng Vũng Áng → double rent.
    await setup((game) => {
      game.players[0].position = 3;
      game.ownership[15] = { owner: 1, houses: 0, mortgaged: false };
    });
    await top('chance', 'advanceToNearest', { target: 'transport' });
    await act({ type: 'ROLL', dice: [1, 3] }); // 3 → 7 (Cơ hội)
    await shot('card-move-and-double-rent');
    await act({ type: 'END_TURN' });

    // Lan lands on "Vào nhà tạm giữ".
    await setup((game) => (game.players[1].position = 25));
    await act({ type: 'ROLL', dice: [2, 3] }); // 25 → 30
    await shot('lan-goes-to-jail');
    await act({ type: 'END_TURN' });

    // Đăng draws a "Ra tù miễn phí" card from Khí vận.
    await setup((game) => (game.players[0].position = 13));
    await top('community', 'jailFree');
    await act({ type: 'ROLL', dice: [1, 3] }); // 13 → 17 (Khí vận)
    await shot('dang-gets-jail-card');

    // ...and offers it to Lan for 500k.
    await click(/Giao dịch/);
    const dialog = page.locator('dialog.trade-dialog');
    await dialog.locator('.trade-side').nth(0).getByLabel(/Thẻ Ra tù/).check();
    await dialog.locator('.trade-side').nth(1).locator('.trade-cash input').fill('500k');
    await shot('trade-jail-card');
    await click(/Gửi đề nghị cho Lan/);
    await click(/Đồng ý/);
    await act({ type: 'END_TURN' });

    // Lan's turn in jail: roll for doubles, pay, or use the card she just bought.
    await shot('lan-jail-options');
    await act({ type: 'ROLL', dice: [1, 2] });
    await shot('lan-stays-in-jail');
    await act({ type: 'END_TURN' });
    await top('chance', 'collect');
    await act({ type: 'ROLL', dice: [2, 3] }); // Đăng 17 → 22 (Cơ hội: collect money)
    await act({ type: 'END_TURN' });
    await click(/Dùng thẻ Ra tù/);
    await shot('lan-uses-jail-card');

    await page.getByRole('button', { name: 'English', exact: true }).click();
    await shot('english');
  },

  /** Đăng completes the light-blue set by trading with Lan, then Minh turns an offer down. */
  async trade({ page, shot, startGame, setup, click }) {
    await startGame(['Đăng', 'Lan', 'Minh']);
    await setup((game) => {
      const give = (owner, ...spaces) => {
        for (const s of spaces) game.ownership[s] = { owner, houses: 0, mortgaged: false };
      };
      give(0, 1, 6, 8, 5); // Đăng: Vườn bưởi, Sơn Kim, Hồ Kẻ Gỗ, Bến xe
      give(1, 3, 9, 15); // Lan: Lò kẹo cu đơ, Cửa khẩu Cầu Treo, Cảng Vũng Áng
      give(2, 11, 13); // Minh: Kỳ Anh, Nghi Xuân
    });
    await shot('board-before');

    await click(/Giao dịch/);
    await shot('trade-dialog-empty');

    const dialog = page.locator('dialog.trade-dialog');
    await dialog.getByLabel(/Bến xe Hà Tĩnh/).check();
    await dialog.locator('.trade-side').nth(0).locator('.trade-cash input').fill('1tr5');
    await dialog.getByLabel(/Cửa khẩu Cầu Treo/).check();
    await shot('trade-dialog-filled');

    await dialog.locator('.trade-side').nth(1).locator('.trade-cash input').fill('abc');
    await shot('trade-dialog-invalid-cash');
    await dialog.locator('.trade-side').nth(1).locator('.trade-cash input').fill('');

    await click(/Gửi đề nghị cho Lan/);
    await shot('offer-shown-to-lan');

    await click(/Đồng ý/);
    await shot('after-accept');

    await click(/Quản lý tài sản/);
    await shot('manage-full-set');
    await page.locator('dialog.manage-dialog').getByRole('button', { name: 'Đóng' }).click();

    await click(/Giao dịch/);
    await page.locator('.partner', { hasText: 'Minh' }).click();
    await dialog.getByLabel(/Vườn bưởi Phúc Trạch/).check();
    await dialog.getByLabel(/Kỳ Anh/).check();
    await click(/Gửi đề nghị cho Minh/);
    await shot('offer-shown-to-minh');
    await click(/Từ chối/);
    await shot('after-reject');
  },

  /**
   * Small screens (run with and without --mobile): a drawn card and a space for sale fit inside the
   * board, a card whose picture can't load keeps its drawn pattern, players sit two by two on a
   * phone, and screens slide in.
   */
  async layout({ page, shot, click, startGame, setup, act }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', () => errors++);
    // The Khí vận picture never arrives, like a page left open across a new release.
    await page.route('**/community*.webp', (route) => route.abort());

    await openFromMenu(page, /Cài đặt/);
    check((await page.locator('.screen-transition.forward').count()) === 1, 'a screen slides in going forward');
    await click(/Quay lại|←/);
    check((await page.locator('.screen-transition.back').count()) === 1, 'and from the other side going back');
    await shot('menu');
    await page.locator('.menu-top .back-button').click();
    check(await page.locator('.hub-game').first().isVisible(), "Dangopoly's menu goes back to the hub");
    await page.locator('.menu-top .back-button').click();
    check(await page.getByRole('button', { name: /Vào chơi/ }).isVisible(), 'and the hub to the entry screen');

    await startGame(['Đăng', 'Lan', 'Minh', 'Hoa']);
    // Land on Cơ hội with the longest chance card showing and a space for sale.
    await act({ type: 'ROLL', dice: [3, 4] });
    const showCard = (deck) =>
      setup(
        new Function(
          'game',
          `const cards = window.__dangopoly.cards[${JSON.stringify(deck)}];
           let longest = 0;
           cards.forEach((c, i) => { if (c.text.vi.length > cards[longest].text.vi.length) longest = i; });
           game.lastCard = { deck: ${JSON.stringify(deck)}, card: longest };
           game.phase = { kind: 'awaitBuy', space: 39 };`,
        ),
      );
    // Waits (up to a few seconds) for the page to settle into the expected state.
    const settles = (test) =>
      page.waitForFunction(test, null, { timeout: 5000 }).then(
        () => true,
        () => false,
      );
    const fits = () =>
      settles(() => {
        const middle = document.querySelector('.board-center');
        return middle.scrollHeight <= middle.clientHeight + 1;
      });
    await showCard('chance');
    await page.waitForTimeout(300);
    const art = await settles(() => document.querySelector('.drawn-card-art img')?.naturalWidth > 0);
    check(art, 'the Cơ hội picture shows');
    check(await fits(), 'the card and the space for sale fit inside the board');
    await shot('card-and-offer');

    if (!mobile) {
      await page.setViewportSize({ width: 1280, height: 650 }); // a short laptop screen
      await page.waitForTimeout(300);
      check(await fits(), 'they still fit on a short laptop screen');
      await shot('short-laptop');
      await page.setViewportSize({ width: 1280, height: 860 });
    }

    await showCard('community');
    await page.waitForTimeout(500);
    const broken = await page.evaluate(() => ({
      img: document.querySelectorAll('.drawn-card-art img').length,
      pattern: getComputedStyle(document.querySelector('.drawn-card-art')).backgroundImage.includes('gradient'),
    }));
    check(broken.img === 0 && broken.pattern, 'a picture that fails to load leaves the drawn pattern, not a broken image');
    await shot('card-without-picture');

    if (mobile) {
      await setup((game) => {
        for (const s of [1, 3, 5, 6]) game.ownership[s] = { owner: 0, houses: 0, mortgaged: false };
      });
      const tops = await page.locator('.player-card').evaluateAll((cards) => cards.map((c) => c.getBoundingClientRect().top));
      // (the current player's card is lifted a little)
      const sameRow = (a, b) => Math.abs(a - b) < 5;
      check(sameRow(tops[0], tops[1]) && sameRow(tops[2], tops[3]) && tops[2] > tops[0] + 20, 'players sit two by two under the board');
      await page.locator('.player-more').first().click();
      const open = await page.locator('.player-card.open .holdings').isVisible();
      check(open, 'tapping a player shows their places');
      await page.locator('.player-card.open').scrollIntoViewIfNeeded();
      await shot('players-open');
    }
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /** One person against two computer players: the bots play their own turns and answer trades. */
  async bots({ page, shot, click, setup }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', () => errors++);
    await openFromMenu(page, /Chơi với máy/);
    const rows = page.locator('.player-row');
    check((await rows.count()) === 3 && (await page.locator('.player-row.is-bot').count()) === 2, 'the setup starts with you and two computer players');
    await rows.first().locator('input').fill('Đăng');
    await rows.nth(2).getByRole('radio', { name: 'Khó' }).click();
    await shot('setup');
    await startInListedOrder(page);
    await page.waitForSelector('.board');
    check((await page.locator('.badge-bot').count()) === 2, 'the computer players are marked in the player list');

    const panel = page.locator('.action-panel');
    const settled = () => page.waitForSelector('.board[data-busy="false"]', { timeout: 20_000 });
    /** Đăng's turn: press whatever ends it (buy if offered). */
    const myTurn = async () => {
      for (let i = 0; i < 8; i++) {
        await settled();
        const buttons = panel.locator('.action-buttons button');
        let pressed = false;
        for (const word of ['Mua', 'Gieo', 'Trả', 'Kết thúc', 'Bỏ qua']) {
          const b = buttons.filter({ hasText: word }).first();
          if (await b.count()) {
            const ends = word === 'Kết thúc';
            await b.click();
            pressed = true;
            if (ends) return;
            break;
          }
        }
        if (!pressed) return;
        await page.waitForTimeout(150);
      }
    };
    const whoseTurn = () => page.evaluate(() => window.__dangopoly.getGame().current);

    await myTurn();
    await page.waitForTimeout(300);
    check((await whoseTurn()) === 1, 'after Đăng, the turn passes to a computer player');
    const thinking = await page.locator('.waiting-note', { hasText: /đang tính/ }).isVisible();
    const noButtons = (await panel.locator('.action-buttons button').count()) === 0;
    check(thinking && noButtons, 'while a bot plays, the screen says it is thinking and shows no buttons');
    await shot('bot-thinking');
    await page.waitForFunction(() => window.__dangopoly.getGame().current === 0 && window.__dangopoly.getGame().phase.kind === 'awaitRoll', null, { timeout: 60_000 });
    check(true, 'both bots play their whole turns by themselves, then it is Đăng’s turn again');
    await settled();
    await shot('back-to-me');

    // Đăng offers a bot a good deal; the bot answers on its own.
    await setup((game) => {
      game.ownership[39] = { owner: 0, houses: 0, mortgaged: false };
    });
    await page.evaluate(() =>
      window.__dangopoly.dispatch({
        type: 'PROPOSE_TRADE',
        offer: { from: 0, to: 1, give: { spaces: [39], cash: 0, jailCards: 0 }, take: { spaces: [], cash: 0, jailCards: 0 } },
      }),
    );
    await page.waitForFunction(() => window.__dangopoly.getGame().phase.kind !== 'tradeOffer', null, { timeout: 10_000 });
    const answered = await page.evaluate(() => window.__dangopoly.getGame().ownership[39].owner);
    check(answered === 1, 'a bot answers a trade offer by itself (and takes a free street)');

    // The game is saved with its bots: continue it after a reload.
    await click(/Trang chủ/);
    await page.goto('about:blank');
    await page.goto(BASE_URL);
    await click(/Vào chơi/);
    check(await page.locator('.hub-saved').isVisible(), "the hub's Dangopoly card says a game is in progress");
    await page.locator('.hub-game', { hasText: 'Dangopoly' }).click();
    await click(/Chơi tiếp/);
    await page.waitForSelector('.board');
    check((await page.locator('.badge-bot').count()) === 2, 'a saved game keeps its computer players');
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /** Winning against a Khó bot: new badges in the summary, the summary saved as a picture, and the records screen. */
  async records({ page, shot, click, setup }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', () => errors++);
    await page.goto(BASE_URL);
    await page.evaluate(() => localStorage.removeItem('dangopoly.records'));

    await openFromMenu(page, /Chơi với máy/);
    const rows = page.locator('.player-row');
    await rows.nth(2).getByRole('button', { name: /Bỏ người chơi/ }).click();
    await rows.first().locator('input').fill('Đăng');
    await rows.nth(1).getByRole('radio', { name: 'Khó' }).click();
    await startInListedOrder(page);
    await page.waitForSelector('.board');

    // Đăng owns a đình on the brown set; the bot owes more than it has and gives up by itself.
    await setup((game) => {
      game.ownership[1] = { owner: 0, houses: 5, mortgaged: false };
      game.ownership[3] = { owner: 0, houses: 5, mortgaged: false };
      game.current = 1;
      game.phase = { kind: 'inDebt', debtor: 1, creditor: 0, amount: 100_000_000, reason: { kind: 'rent', space: 3 } };
    });
    await page.waitForSelector('.summary-dialog', { timeout: 15_000 });
    const badges = await page.locator('.summary-badges li').allTextContents();
    check(['Trận thắng đầu', 'Dựng đình', 'Hạ máy khó'].every((b) => badges.some((text) => text.includes(b))), `the summary shows the new badges (${badges.length})`);
    await shot('summary-badges');

    // Copy: the picture lands on the clipboard as a PNG, ready to paste into a chat.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(BASE_URL).origin });
    await click(/Sao chép ảnh/);
    await page.locator('.summary-share-note', { hasText: /Đã chép ảnh/ }).waitFor({ timeout: 10_000 });
    const copied = await page.evaluate(async () => {
      const items = await navigator.clipboard.read();
      return items[0].types.includes('image/png') ? (await items[0].getType('image/png')).size : 0;
    });
    check(copied > 50_000, `the picture is copied to the clipboard as a PNG (${Math.round(copied / 1024)} KB)`);

    const [download] = await Promise.all([page.waitForEvent('download'), click(/Lưu ảnh/)]);
    const file = path.join(outDir, 'summary-picture.png');
    await download.saveAs(file);
    const png = await readFile(file);
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    check(download.suggestedFilename() === 'dangopoly-tong-ket.png' && width === 1080 && height === 1350, `the summary is saved as a picture (${width}×${height}, ${Math.round(png.length / 1024)} KB)`);

    await page.locator('.summary-dialog').getByRole('button', { name: 'Đóng' }).click();
    await click(/Trang chủ/);
    await click(/Thành tích/);
    const row = page.locator('.records-table tbody tr').first();
    const cells = await row.locator('th, td').allTextContents();
    check(cells[0].includes('Đăng') && cells[1] === '1' && cells[2] === '1', `the records show Đăng: 1 game, 1 win (${cells.join(' | ')})`);
    check((await page.locator('.records-table tbody tr').count()) === 1, 'computer players get no records');
    const earned = await page.locator('.badge-tile:not(.locked)').count();
    check(earned >= 3, `earned badges are shown in color (${earned} of ${await page.locator('.badge-tile').count()})`);
    await shot('records');
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /** The silly bits: dice rolling under the table, and a computer player talking in character. */
  async fun({ page, shot, setup }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', () => errors++);
    await openFromMenu(page, /Chơi với máy/);
    const rows = page.locator('.player-row');
    await rows.nth(2).getByRole('button', { name: /Bỏ người chơi/ }).click();
    await rows.first().locator('input').fill('Đăng');
    await startInListedOrder(page);
    await page.waitForSelector('.board');

    // Each way the dice can go off the table: find a game where the next roll does it that way, then roll.
    for (const how of ['table', 'dog', 'chicken']) {
      const seed = await page.evaluate((how) => {
        const h = window.__dangopoly;
        const g = h.getGame();
        for (let s = 1; s < 200_000; s++) {
          const last = h.applyAction({ ...g, rngState: s }, { type: 'ROLL' }).log.at(-1);
          if (last.type === 'diceFumbled' && last.how === how) return s;
        }
        return null;
      }, how);
      await setup(new Function('game', `game.rngState = ${seed};`));
      const before = await page.evaluate(() => window.__dangopoly.getGame().players[0].position);
      await page.evaluate(() => window.__dangopoly.dispatch({ type: 'ROLL' }));
      await page.locator(`.fx-fumble.how-${how}`).waitFor({ timeout: 3_000 });
      // Hold the scene at its best moment for the picture: the token peeks, the dog grabs, the hen pecks.
      const moment = { table: 1900, dog: 1500, chicken: 1450 }[how];
      await page.evaluate((t) => {
        for (const a of document.querySelector('.fx-fumble').getAnimations({ subtree: true })) {
          a.pause();
          a.currentTime = t;
        }
      }, moment);
      await shot(`dice-fumble-${how}`);
      await page.waitForSelector('.board[data-busy="false"]', { timeout: 15_000 });
      const after = await page.evaluate(() => window.__dangopoly.getGame());
      const redo = await page.locator('.action-panel [data-tutorial="roll"]').textContent();
      check(
        after.players[0].position === before && after.phase.kind === 'awaitRoll' && after.current === 0 && /Gieo lại|Đổ lại/.test(redo),
        `the dice go off the table (${how}): the roll doesn't count, and the button says "${redo.trim()}"`,
      );
    }
    await shot('dice-fumble-after');

    // Cu Đơ lands on "Vào nhà tạm giữ" and says something about it, in character.
    await setup((game) => {
      game.current = 1;
      game.phase = { kind: 'awaitRoll' };
      game.players[1].position = 23;
      game.lastCard = null;
    });
    await page.evaluate(() => window.__dangopoly.dispatch({ type: 'ROLL', dice: [3, 4] }));
    const bubble = page.locator('.talk-bubble', { hasText: 'Cu Đơ' });
    await bubble.waitFor({ timeout: 10_000 });
    const said = await bubble.locator('.talk-text').textContent();
    check(['Vô đây nghỉ mệt chút thôi.', 'Tau vô đây chơi cho biết!'].includes(said), `a bot talks in character when it goes to jail ("${said}")`);
    await shot('bot-talks');
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /** Chế độ Việt: ticking the rules, then haggling, a tantrum, Tết and a funny card on screen. */
  async viet({ page, shot, click, setup, act }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', () => errors++);
    await openFromMenu(page, /Chơi trên một máy/);
    const inputs = page.locator('.player-row input');
    await inputs.nth(0).fill('Đăng');
    await inputs.nth(1).fill('Lan');
    const viet = page.locator('.viet-rules');
    for (const name of [/Tết lì xì/, /Ăn vạ/, /Mặc cả/, /Thẻ vui/]) await viet.getByRole('checkbox', { name }).check();
    await viet.scrollIntoViewIfNeeded();
    await shot('rules');
    await startInListedOrder(page);
    await page.waitForSelector('.board');
    const rules = await page.evaluate(() => window.__dangopoly.getGame().rules.viet);
    check(rules && ['tet', 'anVa', 'macCa', 'funnyCards'].every((k) => rules[k]), 'the four ticked Chế độ Việt rules are on in the game');

    // Mặc cả: Đăng is offered Đường Quang Trung and haggles.
    await setup((game) => {
      game.phase = { kind: 'awaitBuy', space: 39 };
    });
    await click(/Mặc cả/);
    await page.locator('.fx-sticker').waitFor({ timeout: 3_000 });
    const price = await page.locator('.offer-price').textContent();
    check(/4tr/.test(price) && /(3tr2|4tr4)/.test(price), `haggling changes the price, the old one struck through (${price})`);
    check((await page.getByRole('button', { name: /Mặc cả/ }).count()) === 0, 'and only once');
    await shot('haggle');

    // Ăn vạ: Đăng owes more than he has.
    await setup((game) => {
      game.players[0].cash = 1_700_000;
      game.phase = { kind: 'inDebt', debtor: 0, creditor: 1, amount: 2_000_000, reason: { kind: 'rent', space: 39 } };
    });
    await click(/Ăn vạ/);
    await page.locator('.fx-anva').waitFor({ timeout: 3_000 });
    check(await page.getByRole('button', { name: /Trả 1tr6/ }).isVisible(), 'a tantrum takes 20% off the debt, so it can be paid');
    await shot('an-va');

    // Tết: round 4 ends, round 5 begins.
    await setup((game) => {
      game.players[0].cash = 25_000_000;
      game.players[1].cash = 5_000_000;
      game.round = 4;
      game.current = 1;
      game.phase = { kind: 'awaitEndTurn' };
    });
    await act({ type: 'END_TURN' }, { wait: false });
    await page.locator('.fx-tet').waitFor({ timeout: 5_000 });
    const tet = await page.locator('.fx-tet').textContent();
    check(/Tết đến rồi!/.test(tet) && /Đăng lì xì Lan 2tr/.test(tet), `Tết: the richest gives the poorest lì xì (${tet.trim()})`);
    await shot('tet');
    await page.waitForTimeout(3_600);

    // A funny card: Đăng lands on Cơ hội with "Mẹ gọi về ăn cơm" on top.
    await setup((game) => {
      const cards = window.__dangopoly.cards.chance;
      const index = cards.findIndex((c) => c.funny && c.text.vi.startsWith('Mẹ gọi về'));
      game.decks.chance = [index, ...game.decks.chance.filter((c) => c !== index)];
      game.current = 0;
      game.players[0].position = 0;
      game.phase = { kind: 'awaitRoll' };
      game.lastCard = null;
    });
    await act({ type: 'ROLL', dice: [3, 4] });
    const card = await page.locator('.drawn-card').textContent();
    check(/Mẹ gọi về ăn cơm/.test(card), 'a funny card is drawn');
    await shot('funny-card');
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /**
   * Secret missions: on one device (choose whose, pass the device, reveal; finishing one), then two
   * phones online, checking what the server actually sends each phone (needs `npm run server` too).
   */
  async missions({ page, shot, click, setup, act, browser }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', () => errors++);

    // --- One device ---
    await openFromMenu(page, /Chơi trên một máy/);
    const inputs = page.locator('.player-row input');
    await inputs.nth(0).fill('Đăng');
    await inputs.nth(1).fill('Lan');
    await page.locator('.viet-rules').getByRole('checkbox', { name: /Nhiệm vụ bí mật/ }).check();
    await startInListedOrder(page);
    await page.waitForSelector('.board');
    await click(/^.?Nhiệm vụ$/);
    await page.getByRole('button', { name: 'Đăng' }).click();
    check(await page.getByText(/Đưa máy cho Đăng/).isVisible(), 'on one device: choose whose, then "pass the device" before anything shows');
    await shot('pass-device');
    await click(/Xem nhiệm vụ/);
    check((await page.locator('.mission-list li').count()) === 2, 'Đăng sees his two missions');
    await shot('my-missions');
    await page.locator('.missions-dialog').getByRole('button', { name: 'Đóng' }).last().click();

    // Đăng finishes "Điện nước đầy đủ" the moment he owns both.
    await setup((game) => {
      game.players[0].missions = [
        { id: 'powerWater', done: false },
        { id: 'rich', done: false },
      ];
      game.ownership[12] = { owner: 0, houses: 0, mortgaged: false };
      game.ownership[28] = { owner: 0, houses: 0, mortgaged: false };
      game.phase = { kind: 'awaitEndTurn' };
    });
    await act({ type: 'END_TURN' }, { wait: false });
    await page.locator('.fx-mission').waitFor({ timeout: 5_000 });
    const chip = await page.locator('.player-card').first().locator('.badge-missions').textContent();
    const cash = await page.evaluate(() => window.__dangopoly.getGame().players[0].cash);
    check(chip.includes('1/2') && cash === 18_000_000, `finishing one pays 3tr and shows 1/2 (${chip.trim()}, ${cash})`);
    await shot('mission-done');

    // --- Online: two phones; what does each one receive? ---
    const phone = async (name) => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      const p = await ctx.newPage();
      reportCrash(p, name);
      p.on('pageerror', () => errors++);
      const rooms = [];
      p.on('websocket', (ws) => ws.on('framereceived', (frame) => {
        try {
          const msg = JSON.parse(frame.payload);
          if (msg.t === 'room' && msg.room.game) rooms.push(msg.room);
        } catch {
          // not JSON
        }
      }));
      return { name, ctx, page: p, rooms };
    };
    const dang = await phone('Đăng');
    const lan = await phone('Lan');
    await openFromMenu(dang.page, /Chơi online/);
    await dang.page.getByRole('button', { name: 'Tạo phòng' }).first().click();
    await dang.page.getByPlaceholder('Tên').fill('Đăng');
    await dang.page.locator('form').getByRole('button', { name: 'Tạo phòng' }).click();
    const code = (await dang.page.locator('.room-code').textContent()).trim();
    await lan.page.goto(`${BASE_URL}?room=${code}`);
    await lan.page.getByPlaceholder('Tên').fill('Lan');
    await lan.page.getByRole('button', { name: 'Vào phòng' }).first().click();
    await dang.page.waitForFunction(() => document.querySelectorAll('.lobby-seat').length === 2);
    await dang.page.locator('.viet-rules').getByRole('checkbox', { name: /Nhiệm vụ bí mật/ }).check();
    await dang.page.getByRole('radio', { name: /Theo thứ tự/ }).click().catch(() => {});
    await dang.page.getByRole('button', { name: /Bắt đầu ván/ }).click();
    for (const p of [dang, lan]) await p.page.waitForSelector('.board');
    await dang.page.waitForTimeout(800);

    const seen = (p, seat) => p.rooms.at(-1).game.players.map((pl, i) => ({ mine: i === seat, ids: pl.missions.map((m) => m.id) }));
    const dangSees = seen(dang, dang.rooms.at(-1).you);
    const lanSees = seen(lan, lan.rooms.at(-1).you);
    const ownOk = (v) => v.find((x) => x.mine).ids.every((id) => id !== null);
    const othersHidden = (v) => v.filter((x) => !x.mine).every((x) => x.ids.every((id) => id === null));
    check(ownOk(dangSees) && ownOk(lanSees), 'online, each phone receives its own two missions');
    check(othersHidden(dangSees) && othersHidden(lanSees), "and the server sends nobody the other player's unfinished missions");
    const mine = (v) => v.find((x) => x.mine).ids;
    check(mine(dangSees).every((id) => !mine(lanSees).includes(id)), 'nobody shares a mission');
    await dang.page.getByRole('button', { name: /Nhiệm vụ/ }).first().click();
    check((await dang.page.locator('.mission-list li').count()) === 2 && !(await dang.page.getByText(/Đưa máy/).count()), 'online, Nhiệm vụ shows your own missions straight away');
    await dang.page.screenshot({ path: path.join(outDir, 'online-missions.png') });
    for (const p of [dang, lan]) await p.ctx.close();
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /** Chế độ Việt on the roads: a rush-hour jam (taking a xe ôm) and a wandering buffalo (riding it). */
  async roads({ page, shot, click, setup, act }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', () => errors++);
    await openFromMenu(page, /Chơi trên một máy/);
    const inputs = page.locator('.player-row input');
    await inputs.nth(0).fill('Đăng');
    await inputs.nth(1).fill('Lan');
    const viet = page.locator('.viet-rules');
    for (const name of [/Kẹt xe/, /Trâu đi lạc/]) await viet.getByRole('checkbox', { name }).check();
    await startInListedOrder(page);
    await page.waitForSelector('.board');

    // Round 2 is rush hour: the jam spots are marked.
    await setup((game) => {
      game.round = 2;
    });
    check((await page.locator('.status-rush').isVisible()) && (await page.locator('.cell.jammed').count()) === 3, 'at rush hour the three jam spots are marked');
    await act({ type: 'ROLL', dice: [2, 4] });
    check(await page.getByText(/Kẹt xe ở Bến xe Hà Tĩnh/).isVisible(), 'rolling through Bến xe Hà Tĩnh: stuck in traffic');
    await shot('jam');
    await click(/Gọi xe ôm/);
    await page.waitForSelector('.board[data-busy="false"]');
    const after = await page.evaluate(() => {
      const g = window.__dangopoly.getGame();
      return { at: g.players[0].position, cash: g.players[0].cash, phase: g.phase.kind };
    });
    check(after.at === 6 && after.cash === 14_700_000 && after.phase === 'awaitBuy', `a xe ôm (300k) goes the rest of the way (${JSON.stringify(after)})`);

    // A buffalo on Đường Quang Trung, in Đăng's way.
    await setup((game) => {
      game.round = 1;
      game.buffalo = 39;
      game.players[0].position = 32;
      game.phase = { kind: 'awaitRoll' };
      game.lastCard = null;
    });
    check((await page.locator('.cell[data-space="39"] .buffalo-mark').count()) === 1, 'the buffalo stands on its space');
    await act({ type: 'ROLL', dice: [3, 4] });
    check(await page.getByText(/Trâu đi lạc chắn đường/).isVisible(), 'landing on it: deal with the buffalo first');
    await shot('buffalo');
    await click(/Cưỡi trâu/);
    await page.locator('.fx-sticker', { hasText: 'Ụm bò!' }).waitFor({ timeout: 5_000 });
    const rode = await page.evaluate(() => window.__dangopoly.getGame().players[0].position);
    check(rode !== 39, `riding the buffalo carries Đăng on (to space ${rode})`);
    await shot('ride');
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /**
   * The effects after a move, each caught mid-way: the page's clock is under the script's control
   * (page.clock), so a move plays out exactly as far as needed and then everything is frozen.
   */
  async effects({ page, shot, click, setup }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', () => errors++);
    await page.clock.install();
    await openFromMenu(page, /Chơi trên một máy/);
    const inputs = page.locator('.player-row input');
    await click(/Thêm người chơi/);
    for (const [i, name] of ['Đăng', 'Lan', 'Minh'].entries()) await inputs.nth(i).fill(name);
    await startInListedOrder(page);
    await page.waitForSelector('.board');

    const dispatch = (action) => page.evaluate((a) => window.__dangopoly.dispatch(a), action);
    /** Plays the move until the effects appear, then freezes every animation `at` ms into it. */
    const freezeAt = async (selector, at) => {
      for (let i = 0; i < 40 && !(await page.locator(selector).count()); i++) await page.clock.runFor(100);
      await page.evaluate((ms) => {
        for (const a of document.getAnimations()) {
          a.pause();
          a.currentTime = ms;
        }
      }, at);
      return (await page.locator(selector).count()) > 0;
    };
    const settle = () => page.clock.runFor(4000);

    // Buying: the red seal, coins to the bank.
    await setup((game) => {
      game.players[1].position = 10;
      game.players[2].position = 21;
    });
    await dispatch({ type: 'ROLL', dice: [1, 2] }); // Đăng: Xuất phát → Lò kẹo cu đơ
    await settle();
    await dispatch({ type: 'BUY' });
    check(await freezeAt('.fx-seal', 300), 'buying stamps a red seal');
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot('seal-and-coins');
    await settle();

    // Rent: coins fly from Đăng to Lan, who owns the space.
    await setup((game) => {
      game.phase = { kind: 'awaitRoll' };
      game.current = 0;
      game.dice = null;
      game.ownership[6] = { owner: 1, houses: 0, mortgaged: false };
    });
    await dispatch({ type: 'ROLL', dice: [1, 2] }); // 3 → 6
    check(await freezeAt('.fx-money .fx-coin', 450), 'rent sends coins to the owner');
    await shot('rent-coins');
    await settle();

    // Building: dust where the house goes up.
    await setup((game) => {
      game.phase = { kind: 'awaitEndTurn' };
      game.current = 0;
      game.ownership[1] = { owner: 0, houses: 0, mortgaged: false };
      game.ownership[3] = { owner: 0, houses: 0, mortgaged: false };
    });
    await dispatch({ type: 'BUILD_HOUSE', space: 1 });
    check(await freezeAt('.fx-build', 250), 'building raises dust');
    await shot('build-dust');
    await settle();

    // Jail: bars come down.
    await setup((game) => {
      game.phase = { kind: 'awaitRoll' };
      game.current = 0;
      game.dice = null;
      game.players[0].position = 27;
    });
    await dispatch({ type: 'ROLL', dice: [1, 2] }); // → 30, Vào nhà tạm giữ
    check(await freezeAt('.fx-jail', 500), 'going to jail brings down the bars');
    await shot('jail-bars');
    await settle();

    // A festival: the last player of round 2 ends the turn, festivals on; round 3 brings one.
    await setup((game) => {
      game.rules = { ...game.rules, festivals: true };
      game.round = 2;
      game.current = 2;
      game.phase = { kind: 'awaitEndTurn' };
    });
    await dispatch({ type: 'END_TURN' });
    check(await freezeAt('.fx-festival', 900), 'a festival unrolls its banner');
    await shot('festival-banner');
    await settle();

    // Bankrupt: Minh can't pay a big debt and gives up; the token tears.
    await setup((game) => {
      game.current = 2;
      game.players[2].position = 21;
      game.phase = { kind: 'inDebt', debtor: 2, creditor: null, amount: 99_000_000, reason: { kind: 'card' } };
    });
    await dispatch({ type: 'DECLARE_BANKRUPTCY' });
    check(await freezeAt('.fx-tear', 900), 'a bankrupt token tears like paper');
    await shot('bankrupt-tear');
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /** Game types: a round limit with festivals (a festival round, the end, the summary) and a time limit. */
  async modes({ page, shot, click, setup, act }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', () => errors++);
    await openFromMenu(page, /Chơi trên một máy/);
    const inputs = page.locator('.player-row input');
    await click(/Thêm người chơi/);
    for (const [i, name] of ['Đăng', 'Lan', 'Minh'].entries()) await inputs.nth(i).fill(name);
    await page.getByRole('radio', { name: 'Giới hạn vòng' }).click();
    await page.getByRole('radio', { name: '10 vòng' }).click();
    await page.getByLabel(/Lễ hội xứ Nghệ/).check();
    await page.locator('.rules-picker').scrollIntoViewIfNeeded();
    await shot('setup-round-limit');
    await startInListedOrder(page);
    await page.waitForSelector('.board');

    // A festival round, with some land owned.
    await setup((game) => {
      const give = (owner, ...spaces) => spaces.forEach((s) => (game.ownership[s] = { owner, houses: 0, mortgaged: false }));
      give(0, 21, 23, 24);
      give(1, 6, 8, 9);
      give(2, 37, 39);
      game.round = 3;
      game.festival = { id: 'denCuong', group: 'red' };
    });
    await page.waitForSelector('.status-festival');
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot('festival-round');

    // Jump to the end of round 10 with a made-up history, then end the last turn.
    await setup((game) => {
      const rows = [];
      for (let r = 0; r < 10; r++) rows.push([15e6 + r * 900e3 - (r % 3) * 400e3, 15e6 + Math.round(Math.sin(r) * 2e6), 15e6 - r * 600e3]);
      game.worth = rows;
      game.round = 10;
      game.festival = null;
      game.current = 2;
      game.phase = { kind: 'awaitEndTurn' };
      game.players[0].cash = 21e6;
      game.stats = [
        { rentPaid: 1.2e6, rentReceived: 4.5e6, jailed: 1, doubles: 3, bought: 5, housesBuilt: 4, laps: 3, trades: 1, cards: 4 },
        { rentPaid: 2.1e6, rentReceived: 1.8e6, jailed: 3, doubles: 1, bought: 4, housesBuilt: 0, laps: 3, trades: 2, cards: 6 },
        { rentPaid: 3.0e6, rentReceived: 0.6e6, jailed: 0, doubles: 2, bought: 2, housesBuilt: 0, laps: 4, trades: 1, cards: 3 },
      ];
    });
    await act({ type: 'END_TURN' });
    await page.waitForSelector('dialog.summary-dialog');
    check(true, 'the round limit ends the game and the summary opens');
    await shot('summary');
    await page.locator('dialog.summary-dialog').getByRole('button', { name: 'Đóng' }).click();
    await shot('winner-panel');

    // A timed game: the clock in the status bar, then time runs out at the start of a turn.
    await openFromMenu(page, /Chơi trên một máy/);
    await inputs.nth(0).fill('Đăng');
    await inputs.nth(1).fill('Lan');
    await page.getByRole('radio', { name: 'Giới hạn giờ' }).click();
    await startInListedOrder(page);
    await page.waitForSelector('.status-clock');
    await setup((game) => (game.rules.mode.endsAt = Date.now() + 45_000));
    await page.waitForSelector('.status-clock.ending');
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot('time-almost-up');
    await setup((game) => (game.rules.mode.endsAt = Date.now() - 1));
    await page.waitForSelector('dialog.summary-dialog', { timeout: 5_000 });
    check(true, 'the time limit ends the game at the start of a turn');
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /**
   * Online play with three phones in one room: lobby, who goes first, a few turns, a trade offer
   * that pops up on the other player's phone, and a phone that drops out and comes back.
   * Needs the room server too (npm run server). Each picture shows the three phones side by side.
   */
  /** Tiến lên: a straight chosen with any suits is accepted, and the bots play straights (and whole games) on their own. */
  async tienlenstraight({ page, shot }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', (e) => {
      errors++;
      console.error(e.message);
    });
    await page.goto('about:blank');
    await page.goto(BASE_URL);
    await page.getByRole('button', { name: /Vào chơi/ }).click();
    await page.locator('.hub-game', { hasText: 'Tiến lên' }).click();
    await page.getByRole('button', { name: /Chơi với máy/ }).click();
    await page.getByPlaceholder('Tên bạn').fill('Đăng');
    await page.getByRole('button', { name: /Chia bài/ }).click();
    await page.waitForSelector('.tl-hand .pcard');
    await page.waitForFunction(() => window.__tienlen);

    // The hand from the bug report, leading a new round: 5♠ 5♣ 6♥ 7♦ 8♣ J♠ J♦ J♥ K♠ K♣ K♥.
    await page.evaluate(() => {
      const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
      const SUITS = ['♠', '♣', '♦', '♥'];
      const card = (t) => RANKS.indexOf(t.slice(0, -1)) * 4 + SUITS.indexOf(t.slice(-1));
      const mine = '5♠ 5♣ 6♥ 7♦ 8♣ J♠ J♦ J♥ K♠ K♣ K♥'.split(' ').map(card);
      const g = window.__tienlen.get();
      const old = [...g.players[0].hand];
      const spare = old.filter((c) => !mine.includes(c));
      const players = g.players.map((p, i) => {
        if (i === 0) return { ...p, hand: [...mine].sort((a, b) => a - b), passed: false, place: null };
        const hand = p.hand.map((c) => (mine.includes(c) ? spare.shift() : c)).sort((a, b) => a - b);
        return { ...p, hand, passed: false, place: null };
      });
      window.__tienlen.set({ ...g, players, table: null, mustInclude: null, current: 0, phase: 'playing' });
    });
    for (const name of ['5♣', '6♥', '7♦', '8♣']) await page.locator(`.tl-hand .pcard[aria-label="${name}"]`).click();
    const status = (await page.locator('.tl-status').textContent()).trim();
    check(!/không chặn được|doesn't beat|Không chặn|không đủ/i.test(status), `no complaint about 5♣ 6♥ 7♦ 8♣ ("${status}")`);
    const playButton = page.getByRole('button', { name: /^Đánh/ });
    check(await playButton.isEnabled(), 'Đánh is enabled for the straight');
    await shot('straight-chosen');
    await playButton.click();
    await page.waitForFunction(() => window.__tienlen.get().log.some((e) => e.type === 'played' && e.player === 0 && e.kind === 'straight'));
    check((await page.locator('.tl-play .pcard').count()) === 4, 'the straight is on the table');
    await shot('straight-played');

    // Play three games with the hint button (or pass), and see the bots lead straights by themselves.
    let botStraights = 0;
    for (let game = 0; game < 3; game++) {
      for (let step = 0; step < 400 && !(await page.locator('.tl-over').count()); step++) {
        const myTurn = await page.evaluate(() => {
          const g = window.__tienlen.get();
          return g.phase === 'playing' && g.current === 0;
        });
        if (!myTurn) {
          await page.waitForTimeout(200);
          continue;
        }
        const hintButton = page.getByRole('button', { name: /Gợi ý/ });
        if (await hintButton.isEnabled()) await hintButton.click();
        const play = page.getByRole('button', { name: /^Đánh/ });
        const pass = page.getByRole('button', { name: 'Bỏ lượt' });
        if (await play.isEnabled()) await play.click();
        else if (await pass.isEnabled()) await pass.click();
        else console.log('stuck?', (await page.locator('.tl-status').textContent()).trim(), JSON.stringify(await page.evaluate(() => window.__tienlen.get().players[0].hand)));
        await page.waitForTimeout(150);
      }
      await page.locator('.tl-over').waitFor({ timeout: 60_000 });
      botStraights += await page.evaluate(() => window.__tienlen.get().log.filter((e) => e.type === 'played' && e.player !== 0 && e.kind === 'straight').length);
      if (game === 0) await shot('game-over');
      await page.getByRole('button', { name: /Ván mới/ }).click();
      await page.waitForFunction((n) => window.__tienlen.get().game === n, game + 2);
    }
    check(botStraights > 0, `the bots played ${botStraights} straights in three games`);
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /** Tiến lên against three computer players, with the real buttons: from the hub to the end of a game, then the next. */
  async tienlen({ page, shot }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', (e) => {
      errors++;
      console.error(e.message);
    });
    await page.goto('about:blank');
    await page.goto(BASE_URL);
    await page.getByRole('button', { name: /Vào chơi/ }).click();
    const card = page.locator('.hub-game', { hasText: 'Tiến lên' });
    check(await card.isVisible(), 'the hub has a card for Tiến lên');
    await shot('hub');
    await card.click();
    await page.getByRole('button', { name: /Chơi với máy/ }).click();
    await page.getByPlaceholder('Tên bạn').fill('Đăng');
    await shot('setup');
    await page.getByRole('button', { name: /Chia bài/ }).click();
    await page.waitForSelector('.tl-hand .pcard');
    check((await page.locator('.tl-hand .pcard').count()) === 13, 'you are dealt 13 cards');
    check((await page.locator('.tl-seat').count()) === 3, 'three computer players around the table');
    await shot('table');

    // Play the game out: on your turn take the first hint (or pass when there's none); the bots play themselves.
    const play = page.getByRole('button', { name: /^Đánh/ });
    const pass = page.getByRole('button', { name: 'Bỏ lượt' });
    const hint = page.getByRole('button', { name: /Gợi ý/ });
    let mine = 0;
    let botMoves = false;
    let midShot = false;
    for (let step = 0; step < 300 && !(await page.locator('.tl-over').count()); step++) {
      if (await hint.isEnabled().catch(() => false)) {
        await hint.click();
        if (await play.isEnabled()) await play.click();
        else await pass.click();
        mine++;
        if (mine === 3 && !midShot) {
          midShot = true;
          await shot('mid-game');
        }
      } else if (await pass.isEnabled().catch(() => false)) {
        await pass.click();
        mine++;
      } else {
        const before = await page.locator('.tl-log li').first().textContent().catch(() => '');
        await page.waitForTimeout(400);
        const after = await page.locator('.tl-log li').first().textContent().catch(() => '');
        if (before !== after) botMoves = true;
      }
    }
    // A hand can win on the deal (tới trắng): then the game is over before anyone moves.
    const instant = (await page.locator('.tl-log').textContent()).includes('tới trắng');
    if (instant) check(true, 'someone won on the deal (tới trắng), so nobody had to move');
    else {
      check(mine > 0, `you played or passed ${mine} times with the buttons`);
      check(botMoves, 'the computer players move by themselves');
    }
    await page.locator('.tl-over').waitFor({ timeout: 60_000 });
    const ranking = await page.locator('.tl-ranking li').allTextContents();
    check(ranking.length === 4 && /Nhất/.test(ranking[0]), `the game ends with everyone's place (${ranking.map((r) => r.replace(/\s+/g, ' ').trim()).join(' | ')})`);
    await shot('game-over');

    await page.getByRole('button', { name: /Ván mới/ }).click();
    await page.waitForSelector('.tl-hand .pcard');
    check((await page.locator('.screen-title').textContent()).includes('Ván 2'), 'a new game is dealt (Ván 2)');
    await page.getByRole('button', { name: /Quay lại|←/ }).first().click();
    check(await page.getByRole('button', { name: /Chơi với máy/ }).isVisible(), "leaving goes back to Tiến lên's menu");
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /** Tiến lên online: two phones and a computer player in one room (needs `npm run server` too). */
  async tienlenonline({ browser }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    const phone = async (name) => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: dark ? 'dark' : 'light' });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => {
        errors++;
        console.error(`${name}: ${e.message}`);
      });
      reportCrash(page, name);
      return { name, ctx, page };
    };
    const dang = await phone('Đăng');
    const lan = await phone('Lan');
    const save = (p, label) => p.page.screenshot({ path: path.join(outDir, `${label}.png`) });

    // Đăng opens a Tiến lên room from the game's own menu; Lan joins from the link; a bot fills a seat.
    await dang.page.goto(BASE_URL);
    await dang.page.getByRole('button', { name: /Vào chơi/ }).click();
    await dang.page.locator('.hub-game', { hasText: 'Tiến lên' }).click();
    await dang.page.getByRole('button', { name: /Chơi online/ }).click();
    await dang.page.getByRole('button', { name: 'Tạo phòng' }).first().click();
    await dang.page.getByPlaceholder('Tên').fill('Đăng');
    await dang.page.locator('form').getByRole('button', { name: 'Tạo phòng' }).click();
    const code = (await dang.page.locator('.room-code').textContent()).trim();
    check((await dang.page.locator('.lobby-title').textContent()).includes('Tiến lên'), `a Tiến lên room is created (${code})`);
    check((await dang.page.locator('.cash-field').count()) === 0, "the lobby has none of Dangopoly's options");
    await lan.page.goto(`${BASE_URL}?room=${code}`);
    await lan.page.waitForSelector('.lobby-seat');
    await lan.page.getByPlaceholder('Tên').fill('Lan');
    await lan.page.getByRole('button', { name: 'Vào phòng' }).click();
    await lan.page.waitForSelector('.badge-you');
    await dang.page.getByRole('button', { name: 'Thêm máy chơi cùng' }).click();
    await dang.page.waitForFunction(() => document.querySelectorAll('.lobby-seat').length === 3);
    await save(dang, 'lobby');
    await dang.page.getByRole('button', { name: /Bắt đầu ván/ }).click();
    for (const p of [dang, lan]) await p.page.waitForSelector('.tl-hand .pcard');
    const hands = await Promise.all([dang, lan].map((p) => p.page.locator('.tl-hand .pcard').evaluateAll((cards) => cards.map((c) => c.getAttribute('aria-label')))));
    check(hands.every((h) => h.length === 13) && !hands[0].some((c) => hands[1].includes(c)), 'each phone is dealt its own 13 cards');
    check((await lan.page.locator('.tl-seat').count()) === 2, "each phone shows the other two players' seats");

    // What a phone without a seat actually receives: card counts, never cards, and no shuffle.
    const server = BASE_URL.includes('github.io') ? 'wss://dangopoly-server.danglayloi1.workers.dev' : 'ws://localhost:8787';
    const seen = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`${server}/room/${code}`);
      ws.onopen = () => ws.send(JSON.stringify({ t: 'look' }));
      ws.onerror = () => reject(new Error('could not reach the room'));
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.t !== 'room') return;
        ws.close();
        resolve(msg.room);
      };
    });
    check(
      seen.kind === 'tienlen' && seen.tienlen.rngState === 0 && seen.tienlen.players.every((p) => p.hand.length === 13 && p.hand.every((c) => c === -1)),
      'a watcher receives how many cards each player holds, and nothing else',
    );
    await save(lan, 'table');

    // Play it out: whoever's phone has the turn takes the first hint (or passes); the bot plays itself.
    let moves = { Đăng: 0, Lan: 0 };
    for (let step = 0; step < 500 && !(await dang.page.locator('.tl-over').count()); step++) {
      let moved = false;
      for (const p of [dang, lan]) {
        const hint = p.page.getByRole('button', { name: /Gợi ý/ });
        const pass = p.page.getByRole('button', { name: 'Bỏ lượt' });
        if (await hint.isEnabled().catch(() => false)) {
          await hint.click();
          const play = p.page.getByRole('button', { name: /^Đánh/ });
          if (await play.isEnabled()) await play.click();
          else await pass.click();
        } else if (await pass.isEnabled().catch(() => false)) {
          await pass.click(); // nothing beats the table
        } else continue;
        moves[p.name]++;
        moved = true;
        if (moves.Đăng + moves.Lan === 4) await save(dang, 'mid-game');
        await p.page.waitForTimeout(300);
      }
      if (!moved) await dang.page.waitForTimeout(300);
    }
    // A hand can win on the deal (tới trắng): then the game is over before anyone moves.
    const instant = (await dang.page.locator('.tl-log').textContent()).includes('tới trắng');
    check(
      (moves.Đăng > 0 && moves.Lan > 0) || instant,
      instant ? 'someone won on the deal (tới trắng), so nobody had to move' : `both phones played their own turns (Đăng ${moves.Đăng}, Lan ${moves.Lan}); the bot played its own`,
    );
    await dang.page.locator('.tl-over').waitFor({ timeout: 30_000 });
    await lan.page.locator('.tl-over').waitFor({ timeout: 30_000 });
    const ranks = await Promise.all([dang, lan].map((p) => p.page.locator('.tl-ranking li').allTextContents()));
    check(ranks[0].join() === ranks[1].join() && ranks[0].length === 3, `both phones show the same ranking (${ranks[0].map((r) => r.replace(/\s+/g, ' ').trim()).join(' | ')})`);
    check(
      (await lan.page.getByRole('button', { name: /Ván mới/ }).count()) === 0 && (await lan.page.locator('.tl-waiting').textContent()).includes('Đăng'),
      'only the host can deal again; Lan waits for Đăng',
    );
    await save(lan, 'game-over');
    await dang.page.getByRole('button', { name: /Ván mới/ }).click();
    for (const p of [dang, lan]) await p.page.locator('.screen-title', { hasText: 'Ván 2' }).waitFor({ timeout: 10_000 });
    check(true, 'the host deals again: Ván 2 on both phones');

    check(errors === 0, `no errors on any phone (${errors})`);
    await dang.ctx.close();
    await lan.ctx.close();
  },

  /** Crazy Eights against three computer players, with the real buttons, from the hub to the next game. */
  async eights({ page, shot }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', (e) => {
      errors++;
      console.error(e.message);
    });
    await page.goto('about:blank');
    await page.goto(BASE_URL);
    await page.getByRole('button', { name: /Vào chơi/ }).click();
    const card = page.locator('.hub-game', { hasText: 'Tám Điên' });
    check(await card.isVisible(), 'the hub has a card for Crazy Eights (Tám Điên)');
    await shot('hub');
    await card.click();
    await page.getByRole('button', { name: /Chơi với máy/ }).click();
    await page.getByPlaceholder('Tên bạn').fill('Đăng');
    await page.getByRole('button', { name: /Chia bài/ }).click();
    await page.waitForSelector('.tl-hand .pcard');
    check((await page.locator('.tl-hand .pcard').count()) === 5, 'four players: five cards each');
    check((await page.locator('.e8-pile .pcard').count()) === 1, 'a card is turned up on the pile');
    await shot('table');

    let mine = 0;
    let eights = 0;
    let shotMid = false;
    for (let step = 0; step < 600 && !(await page.locator('.tl-over').count()); step++) {
      const playable = page.locator('.tl-hand button.pcard:not(:disabled)');
      const pass = page.getByRole('button', { name: 'Bỏ lượt' });
      const draw = page.locator('.tl-actions .primary');
      if ((await playable.count()) > 0) {
        await playable.first().click();
        if (await page.locator('.e8-suit-picker').count()) {
          if (!eights++) await shot('choose-suit');
          await page.locator('.e8-suit-choice').first().click();
        }
        mine++;
      } else if (await pass.isEnabled().catch(() => false)) {
        await pass.click();
        mine++;
      } else if (await draw.isEnabled().catch(() => false)) {
        await draw.click();
        mine++;
      } else {
        await page.waitForTimeout(300);
      }
      if (mine === 4 && !shotMid) {
        shotMid = true;
        await shot('mid-game');
      }
    }
    check(mine > 0, `you played, drew or passed ${mine} times with the buttons`);
    await page.locator('.tl-over').waitFor({ timeout: 60_000 });
    const winner = await page.locator('.e8-winner').textContent();
    check(/hết bài trước/.test(winner), `the game ends with a winner and points ("${winner.trim()}")`);
    await shot('game-over');
    await page.getByRole('button', { name: /Ván mới/ }).click();
    await page.locator('.screen-title', { hasText: 'Ván 2' }).waitFor();
    check(true, 'a new game is dealt (Ván 2)');
    await page.getByRole('button', { name: /Quay lại|←/ }).first().click();
    check(await page.getByRole('button', { name: /Chơi với máy/ }).isVisible(), "leaving goes back to Crazy Eights' menu");
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /** Crazy Eights online: two phones and a computer player in one room (needs `npm run server` too). */
  async eightsonline({ browser }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    const phone = async (name) => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: dark ? 'dark' : 'light' });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => {
        errors++;
        console.error(`${name}: ${e.message}`);
      });
      reportCrash(page, name);
      return { name, ctx, page };
    };
    const dang = await phone('Đăng');
    const lan = await phone('Lan');
    const save = (p, label) => p.page.screenshot({ path: path.join(outDir, `${label}.png`) });

    await dang.page.goto(BASE_URL);
    await dang.page.getByRole('button', { name: /Vào chơi/ }).click();
    await dang.page.locator('.hub-game', { hasText: 'Tám Điên' }).click();
    await dang.page.getByRole('button', { name: /Chơi online/ }).click();
    await dang.page.getByRole('button', { name: 'Tạo phòng' }).first().click();
    await dang.page.getByPlaceholder('Tên').fill('Đăng');
    await dang.page.locator('form').getByRole('button', { name: 'Tạo phòng' }).click();
    const code = (await dang.page.locator('.room-code').textContent()).trim();
    check((await dang.page.locator('.lobby-title').textContent()).includes('Tám Điên'), `a Crazy Eights room is created (${code})`);
    await lan.page.goto(`${BASE_URL}?room=${code}`);
    await lan.page.waitForSelector('.lobby-seat');
    await lan.page.getByPlaceholder('Tên').fill('Lan');
    await lan.page.getByRole('button', { name: 'Vào phòng' }).click();
    await lan.page.waitForSelector('.badge-you');
    await dang.page.getByRole('button', { name: 'Thêm máy chơi cùng' }).click();
    await dang.page.waitForFunction(() => document.querySelectorAll('.lobby-seat').length === 3);
    await dang.page.getByRole('button', { name: /Bắt đầu ván/ }).click();
    for (const p of [dang, lan]) await p.page.waitForSelector('.tl-hand .pcard');
    const hands = await Promise.all([dang, lan].map((p) => p.page.locator('.tl-hand .pcard').evaluateAll((cards) => cards.map((c) => c.getAttribute('aria-label')))));
    check(hands.every((h) => h.length === 5) && !hands[0].some((c) => hands[1].includes(c)), 'each phone is dealt its own five cards');

    // What a phone without a seat receives: counts for hands and the deck, the pile face up, no shuffle.
    const server = BASE_URL.includes('github.io') ? 'wss://dangopoly-server.danglayloi1.workers.dev' : 'ws://localhost:8787';
    const seen = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`${server}/room/${code}`);
      ws.onopen = () => ws.send(JSON.stringify({ t: 'look' }));
      ws.onerror = () => reject(new Error('could not reach the room'));
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.t !== 'room') return;
        ws.close();
        resolve(msg.room);
      };
    });
    const g = seen.eights;
    check(
      seen.kind === 'eights' && g.rngState === 0 && g.deck.length > 0 && g.deck.every((c) => c === -1) && g.players.every((p) => p.hand.every((c) => c === -1)) && g.pile[0] >= 0,
      'a watcher receives counts for every hand and the deck, the pile face up, and nothing else',
    );
    await save(lan, 'table');

    const moves = { Đăng: 0, Lan: 0 };
    for (let step = 0; step < 800 && !(await dang.page.locator('.tl-over').count()); step++) {
      let moved = false;
      for (const p of [dang, lan]) {
        const playable = p.page.locator('.tl-hand button.pcard:not(:disabled)');
        const pass = p.page.getByRole('button', { name: 'Bỏ lượt' });
        const draw = p.page.locator('.tl-actions .primary');
        if ((await playable.count()) > 0) {
          await playable.first().click();
          if (await p.page.locator('.e8-suit-picker').count()) await p.page.locator('.e8-suit-choice').first().click();
        } else if (await pass.isEnabled().catch(() => false)) await pass.click();
        else if (await draw.isEnabled().catch(() => false)) await draw.click();
        else continue;
        moves[p.name]++;
        moved = true;
        if (moves.Đăng + moves.Lan === 3) await save(dang, 'mid-game');
        await p.page.waitForTimeout(300);
      }
      if (!moved) await dang.page.waitForTimeout(300);
    }
    check(moves.Đăng > 0 && moves.Lan > 0, `both phones played their own turns (Đăng ${moves.Đăng}, Lan ${moves.Lan}); the bot played its own`);
    for (const p of [dang, lan]) await p.page.locator('.tl-over').waitFor({ timeout: 30_000 });
    const winners = await Promise.all([dang, lan].map((p) => p.page.locator('.e8-winner').textContent()));
    check(winners[0] === winners[1], `both phones show the same result ("${winners[0].trim()}")`);
    check((await lan.page.getByRole('button', { name: /Ván mới/ }).count()) === 0, 'only the host can deal again');
    await save(lan, 'game-over');
    await dang.page.getByRole('button', { name: /Ván mới/ }).click();
    for (const p of [dang, lan]) await p.page.locator('.screen-title', { hasText: 'Ván 2' }).waitFor({ timeout: 10_000 });
    check(true, 'the host deals again: Ván 2 on both phones');
    check(errors === 0, `no errors on any phone (${errors})`);
    await dang.ctx.close();
    await lan.ctx.close();
  },

  /** Màu Mè against three computer players, with the real buttons, from the hub to the next game. */
  async maume({ page, shot }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', (e) => {
      errors++;
      console.error(e.message);
    });
    await page.goto('about:blank');
    await page.goto(BASE_URL);
    await page.getByRole('button', { name: /Vào chơi/ }).click();
    const card = page.locator('.hub-game', { hasText: 'Màu Mè' });
    check(await card.isVisible(), 'the hub has a card for Màu Mè');
    await shot('hub');
    await card.click();
    await page.getByRole('button', { name: /Chơi với máy/ }).click();
    await page.getByPlaceholder('Tên bạn').fill('Đăng');
    await page.getByRole('button', { name: /Chia bài/ }).click();
    await page.waitForSelector('.tl-hand .pcard');
    check((await page.locator('.tl-hand .pcard').count()) === 7, 'four players: seven cards each');
    check((await page.locator('.e8-pile .mcard').count()) === 1, 'a card is turned up on the pile');
    await shot('table');

    let mine = 0;
    let eights = 0;
    let shotMid = false;
    let shotLast = false;
    for (let step = 0; step < 600 && !(await page.locator('.tl-over').count()); step++) {
      const playable = page.locator('.tl-hand button.pcard:not(:disabled)');
      const pass = page.getByRole('button', { name: 'Bỏ lượt' });
      const draw = page.locator('.tl-actions .primary');
      if ((await playable.count()) > 0) {
        await playable.first().click();
        if (await page.locator('.mm-color-picker').count()) {
          if (!eights++) await shot('choose-color');
          await page.locator('.mm-color-choice').first().click();
        }
        mine++;
      } else if (await pass.isEnabled().catch(() => false)) {
        await pass.click();
        mine++;
      } else if (await draw.isEnabled().catch(() => false)) {
        await draw.click();
        mine++;
      } else {
        await page.waitForTimeout(300);
      }
      if (!shotLast && (await page.locator('.mm-last').count())) {
        shotLast = true;
        await shot('last-card');
      }
      if (mine === 4 && !shotMid) {
        shotMid = true;
        await shot('mid-game');
      }
    }
    check(mine > 0, `you played, drew or passed ${mine} times with the buttons`);
    await page.locator('.tl-over').waitFor({ timeout: 60_000 });
    const winner = await page.locator('.e8-winner').textContent();
    check(/hết bài trước/.test(winner), `the game ends with a winner and points ("${winner.trim()}")`);
    await shot('game-over');
    await page.getByRole('button', { name: /Ván mới/ }).click();
    await page.locator('.screen-title', { hasText: 'Ván 2' }).waitFor();
    check(true, 'a new game is dealt (Ván 2)');
    await page.getByRole('button', { name: /Quay lại|←/ }).first().click();
    check(await page.getByRole('button', { name: /Chơi với máy/ }).isVisible(), "leaving goes back to Màu Mè's menu");
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /** Màu Mè online: two phones and a computer player in one room (needs `npm run server` too). */
  async maumeonline({ browser }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    const phone = async (name) => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: dark ? 'dark' : 'light' });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => {
        errors++;
        console.error(`${name}: ${e.message}`);
      });
      reportCrash(page, name);
      return { name, ctx, page };
    };
    const dang = await phone('Đăng');
    const lan = await phone('Lan');
    const save = (p, label) => p.page.screenshot({ path: path.join(outDir, `${label}.png`) });

    await dang.page.goto(BASE_URL);
    await dang.page.getByRole('button', { name: /Vào chơi/ }).click();
    await dang.page.locator('.hub-game', { hasText: 'Màu Mè' }).click();
    await dang.page.getByRole('button', { name: /Chơi online/ }).click();
    await dang.page.getByRole('button', { name: 'Tạo phòng' }).first().click();
    await dang.page.getByPlaceholder('Tên').fill('Đăng');
    await dang.page.locator('form').getByRole('button', { name: 'Tạo phòng' }).click();
    const code = (await dang.page.locator('.room-code').textContent()).trim();
    check((await dang.page.locator('.lobby-title').textContent()).includes('Màu Mè'), `a Màu Mè room is created (${code})`);
    await lan.page.goto(`${BASE_URL}?room=${code}`);
    await lan.page.waitForSelector('.lobby-seat');
    await lan.page.getByPlaceholder('Tên').fill('Lan');
    await lan.page.getByRole('button', { name: 'Vào phòng' }).click();
    await lan.page.waitForSelector('.badge-you');
    await dang.page.getByRole('button', { name: 'Thêm máy chơi cùng' }).click();
    await dang.page.waitForFunction(() => document.querySelectorAll('.lobby-seat').length === 3);
    await dang.page.getByRole('button', { name: /Bắt đầu ván/ }).click();
    for (const p of [dang, lan]) await p.page.waitForSelector('.tl-hand .pcard');
    const hands = await Promise.all([dang, lan].map((p) => p.page.locator('.tl-hand .pcard').evaluateAll((cards) => cards.map((c) => c.getAttribute('aria-label')))));
    check(hands.every((h) => h.length === 7), 'each phone is dealt seven cards of its own');

    // What a phone without a seat receives: counts for hands and the deck, the pile face up, no shuffle.
    const server = BASE_URL.includes('github.io') ? 'wss://dangopoly-server.danglayloi1.workers.dev' : 'ws://localhost:8787';
    const seen = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`${server}/room/${code}`);
      ws.onopen = () => ws.send(JSON.stringify({ t: 'look' }));
      ws.onerror = () => reject(new Error('could not reach the room'));
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.t !== 'room') return;
        ws.close();
        resolve(msg.room);
      };
    });
    const g = seen.maume;
    check(
      seen.kind === 'maume' && g.rngState === 0 && g.deck.length > 0 && g.deck.every((c) => c === -1) && g.players.every((p) => p.hand.every((c) => c === -1)) && g.pile[0] >= 0,
      'a watcher receives counts for every hand and the deck, the pile face up, and nothing else',
    );
    await save(lan, 'table');

    const moves = { Đăng: 0, Lan: 0 };
    for (let step = 0; step < 800 && !(await dang.page.locator('.tl-over').count()); step++) {
      let moved = false;
      for (const p of [dang, lan]) {
        const playable = p.page.locator('.tl-hand button.pcard:not(:disabled)');
        const pass = p.page.getByRole('button', { name: 'Bỏ lượt' });
        const draw = p.page.locator('.tl-actions .primary');
        if ((await playable.count()) > 0) {
          await playable.first().click();
          if (await p.page.locator('.mm-color-picker').count()) await p.page.locator('.mm-color-choice').first().click();
        } else if (await pass.isEnabled().catch(() => false)) await pass.click();
        else if (await draw.isEnabled().catch(() => false)) await draw.click();
        else continue;
        moves[p.name]++;
        moved = true;
        if (moves.Đăng + moves.Lan === 3) await save(dang, 'mid-game');
        await p.page.waitForTimeout(300);
      }
      if (!moved) await dang.page.waitForTimeout(300);
    }
    check(moves.Đăng > 0 && moves.Lan > 0, `both phones played their own turns (Đăng ${moves.Đăng}, Lan ${moves.Lan}); the bot played its own`);
    for (const p of [dang, lan]) await p.page.locator('.tl-over').waitFor({ timeout: 30_000 });
    const winners = await Promise.all([dang, lan].map((p) => p.page.locator('.e8-winner').textContent()));
    check(winners[0] === winners[1], `both phones show the same result ("${winners[0].trim()}")`);
    check((await lan.page.getByRole('button', { name: /Ván mới/ }).count()) === 0, 'only the host can deal again');
    await save(lan, 'game-over');
    await dang.page.getByRole('button', { name: /Ván mới/ }).click();
    for (const p of [dang, lan]) await p.page.locator('.screen-title', { hasText: 'Ván 2' }).waitFor({ timeout: 10_000 });
    check(true, 'the host deals again: Ván 2 on both phones');
    check(errors === 0, `no errors on any phone (${errors})`);
    await dang.ctx.close();
    await lan.ctx.close();
  },

  /** Màu Mè's tutorial, followed step by step with real taps (and one wrong move). */
  async maumelesson({ page, shot }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', (e) => {
      errors++;
      console.error(e.message);
    });
    const at = (n) => page.locator('.lesson-step', { hasText: `Bước ${n}/` }).waitFor({ timeout: 10_000 });
    const card = (name) => page.locator(`.tl-hand .pcard[aria-label="${name}"]`);
    await page.goto('about:blank');
    await page.goto(BASE_URL);
    await page.getByRole('button', { name: /Vào chơi/ }).click();
    await page.locator('.hub-game', { hasText: 'Màu Mè' }).click();
    await page.getByRole('button', { name: /Hướng dẫn chơi/ }).click();
    await page.locator('.lesson-bubble').waitFor();
    await shot('1-intro');
    await page.getByRole('button', { name: /Tiếp/ }).click();
    await at(2);
    check(await card('Son 8').evaluate((el) => el.classList.contains('glow')), 'the lesson points at Son 8');
    await shot('2-follow-color');
    await card('Son 8').click();
    await at(3);
    check((await page.locator('.e8-pile .mcard').getAttribute('aria-label')) === 'Nghệ 8', 'Cu Đơ answers with Nghệ 8 by himself');
    // A card the step doesn't ask for (the +4 fits, but it's worth keeping) is refused.
    await card('+4').click();
    await page.locator('.mm-color-choice').first().click();
    await page.locator('.lesson-wrong').waitFor();
    check((await card('+4').count()) === 1, "a move the step doesn't ask for is refused, with a reminder");
    await shot('3-wrong-move');
    await card('Lá 8').click();
    await at(4);
    await card('Lá Chặn').click();
    await at(5);
    await card('Lá +2').click();
    await at(6);
    await shot('6-draw');
    await page.locator('.tl-actions .primary').click(); // Rút bài
    await at(7);
    await card('Lá 6').click();
    await at(8);
    await card('Chàm 4').click();
    await at(9);
    check((await page.locator('.tl-status .mm-last').count()) === 1, 'down to one card: "Báo!"');
    await shot('9-bao');
    await card('+4').click();
    await page.locator('.mm-color-picker').waitFor();
    await shot('9-pick-color');
    await page.locator('.mm-color-choice').nth(2).click(); // lá
    await at(10);
    check((await page.locator('.tl-hand .pcard').count()) === 0, 'following every step, you go out with the +4');
    await shot('10-done');
    await page.getByRole('button', { name: /Chơi với máy/ }).click();
    check(await page.getByRole('button', { name: /Chia bài/ }).isVisible(), 'after the lesson, straight to a game against the computer');
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /** The card games' tutorials, followed step by step with real taps (and one wrong move). */
  async lessons({ page, shot }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', (e) => {
      errors++;
      console.error(e.message);
    });
    const at = (n) => page.locator('.lesson-step', { hasText: `Bước ${n}/` }).waitFor({ timeout: 10_000 });
    const card = (name) => page.locator(`.tl-hand .pcard[aria-label="${name}"]`);
    const open = async (game) => {
      await page.goto('about:blank');
      await page.goto(BASE_URL);
      await page.getByRole('button', { name: /Vào chơi/ }).click();
      await page.locator('.hub-game', { hasText: game }).click();
      await page.getByRole('button', { name: /Hướng dẫn chơi/ }).click();
      await page.locator('.lesson-bubble').waitFor();
    };

    // Tiến lên.
    await open('Tiến lên');
    await shot('tienlen-1-intro');
    await page.getByRole('button', { name: /Tiếp/ }).click();
    await at(2);
    check(await card('3♠').evaluate((el) => el.classList.contains('glow')), 'the lesson points at the 3♠');
    await card('3♠').click();
    await page.getByRole('button', { name: /^Đánh/ }).click();
    await at(3);
    check((await page.locator('.tl-play .pcard').getAttribute('aria-label')) === '4♣', 'Cu Đơ answers with the 4♣ by himself');
    await page.getByRole('button', { name: 'Bỏ lượt' }).click();
    await at(4);
    await card('2♠').click();
    await page.getByRole('button', { name: /^Đánh/ }).click();
    await at(5);
    await shot('tienlen-5-straight');
    // A move the step doesn't ask for is refused, and the cards stay in your hand.
    await card('9♠').click();
    await page.getByRole('button', { name: /^Đánh/ }).click();
    await page.locator('.lesson-wrong').waitFor();
    check((await card('9♠').count()) === 1, 'a move the step doesn\'t ask for is refused, with a reminder');
    await shot('tienlen-wrong-move');
    check((await page.locator('.tl-hand .pcard.selected').count()) === 0, 'and the choice is cleared, ready to try again');
    for (const c of ['6♣', '7♥', '8♠']) await card(c).click();
    await page.getByRole('button', { name: /^Đánh/ }).click();
    await at(6);
    for (const c of ['9♠', '9♥']) await card(c).click();
    await page.getByRole('button', { name: /^Đánh/ }).click();
    await at(7);
    check((await page.locator('.tl-hand .pcard').count()) === 0, 'Tiến lên: following every step, you go out first');
    await shot('tienlen-7-done');
    await page.getByRole('button', { name: /Chơi với máy/ }).click();
    check(await page.getByRole('button', { name: /Chia bài/ }).isVisible(), 'after the lesson, straight to a game against the computer');

    // Crazy Eights.
    await open('Tám Điên');
    await page.getByRole('button', { name: /Tiếp/ }).click();
    const steps = [
      [2, '5♥'],
      [3, '9♥'],
      [4, 'Q♣'],
      [5, '2♣'],
    ];
    for (const [n, c] of steps) {
      await at(n);
      await card(c).click();
    }
    await at(6);
    await shot('eights-6-draw');
    await page.locator('.tl-actions .primary').click(); // Rút bài
    await at(7);
    await card('6♣').click();
    await at(8);
    await card('4♦').click();
    await at(9);
    await card('8♠').click();
    await page.locator('.e8-suit-picker').waitFor();
    await page.locator('.e8-suit-choice').nth(3).click(); // hearts
    await at(10);
    check((await page.locator('.tl-hand .pcard').count()) === 0, 'Crazy Eights: following every step, you go out with the 8');
    await shot('eights-10-done');
    await page.getByRole('button', { name: 'Xong' }).click();
    check(await page.getByRole('button', { name: /Hướng dẫn chơi/ }).isVisible(), "leaving the lesson goes back to the game's menu");
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /** Pháo Tết against three computer players, with the real buttons, from the hub to the next game. */
  async phao({ page, shot }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', (e) => {
      errors++;
      console.error(e.message);
    });
    await page.goto('about:blank');
    await page.goto(BASE_URL);
    await page.getByRole('button', { name: /Vào chơi/ }).click();
    const card = page.locator('.hub-game', { hasText: 'Pháo Tết' });
    check(await card.isVisible(), 'the hub has a card for Pháo Tết');
    await shot('hub');
    await card.click();
    await page.getByRole('button', { name: /Chơi với máy/ }).click();
    await page.getByPlaceholder('Tên bạn').fill('Đăng');
    await page.getByRole('button', { name: /Chia bài/ }).click();
    await page.waitForSelector('.tl-hand .phcard');
    check((await page.locator('.tl-hand .phcard').count()) === 6, 'a bucket and five cards each');
    check((await page.locator('.tl-hand .ph-xo').count()) >= 1, 'your hand has a bucket of water');
    check(/3 pháo/.test(await page.locator('.ph-danger').textContent()), 'four players: three firecrackers in the deck');
    await shot('table');

    // Look at a card, then play a peek if there is one.
    await page.locator('.tl-hand .phcard').first().click();
    check(await page.locator('.ph-info').isVisible(), 'tapping a card says what it does');
    await page.getByRole('button', { name: 'Thôi' }).click();
    const peekCard = page.locator('.tl-hand .ph-nhom').first();
    if (await peekCard.count()) {
      await peekCard.click();
      await page.getByRole('button', { name: /^Đánh Nhòm/ }).click();
      await page.locator('.ph-peek').waitFor();
      check((await page.locator('.ph-peek .phcard').count()) === Math.min(3, Number((await page.locator('.e8-count').textContent()).trim())), 'Nhòm shows the top three cards');
      await shot('peek');
    }

    let draws = 0;
    let shotBurst = false;
    let shotHide = false;
    for (let step = 0; step < 400 && !(await page.locator('.tl-over').count()); step++) {
      if (!shotBurst && (await page.locator('.ph-burst').count())) {
        shotBurst = true;
        await shot('bang');
      }
      const hide = page.locator('.ph-hide');
      if (await hide.count()) {
        if (!shotHide) {
          shotHide = true;
          await shot('hide');
        }
        await hide.getByRole('button').last().click(); // anywhere
        continue;
      }
      const draw = page.locator('.ph-actions .primary');
      if (await draw.isEnabled().catch(() => false)) {
        await draw.click();
        draws++;
      } else await page.waitForTimeout(250);
    }
    check(draws > 0, `you drew ${draws} times with the button`);
    await page.locator('.tl-over').waitFor({ timeout: 90_000 });
    const winner = await page.locator('.ph-winner').textContent();
    check(/còn lại cuối cùng/.test(winner), `the game ends with one player left ("${winner.trim()}")`);
    check((await page.locator('.tl-ranking li').count()) === 4, 'the result lists everyone');
    await shot('game-over');
    await page.getByRole('button', { name: /Ván mới/ }).click();
    await page.locator('.screen-title', { hasText: 'Ván 2' }).waitFor();
    check(true, 'a new game is dealt (Ván 2)');
    await page.getByRole('button', { name: /Quay lại|←/ }).first().click();
    check(await page.getByRole('button', { name: /Chơi với máy/ }).isVisible(), "leaving goes back to Pháo Tết's menu");
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /** Pháo Tết's tutorial, followed step by step with real taps (and one wrong move). */
  async phaolesson({ page, shot }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', (e) => {
      errors++;
      console.error(e.message);
    });
    const at = (n) => page.locator('.lesson-step', { hasText: `Bước ${n}/` }).waitFor({ timeout: 15_000 });
    const card = (kind) => page.locator(`.tl-hand .ph-${kind}`).first();
    await page.goto('about:blank');
    await page.goto(BASE_URL);
    await page.getByRole('button', { name: /Vào chơi/ }).click();
    await page.locator('.hub-game', { hasText: 'Pháo Tết' }).click();
    await page.getByRole('button', { name: /Hướng dẫn chơi/ }).click();
    await page.locator('.lesson-bubble').waitFor();
    await shot('1-intro');
    await page.getByRole('button', { name: /Tiếp/ }).click();
    await at(2);
    check(await card('nhom').evaluate((el) => el.classList.contains('glow')), 'the lesson points at Nhòm');
    // Drawing isn't what the step asks for: refused, with a reminder.
    await page.locator('.ph-actions .primary').click();
    await page.locator('.lesson-wrong').waitFor();
    check((await page.locator('.tl-hand .phcard').count()) === 6, "a move the step doesn't ask for is refused");
    await card('nhom').click();
    await page.getByRole('button', { name: /^Đánh Nhòm/ }).click();
    await at(3);
    check((await page.locator('.ph-peek .ph-phao').count()) === 1, 'the peek shows the firecracker on top');
    await shot('3-peek');
    await card('ne').click();
    await page.getByRole('button', { name: /^Đánh Né/ }).click();
    await at(4);
    await shot('4-cu-do-put-it-out');
    await card('banhChung').click();
    check((await page.locator('.tl-hand .ph-banhChung.selected').count()) === 2, 'tapping one Bánh chưng picks the pair');
    await page.locator('.ph-target', { hasText: 'Cu Đơ' }).click();
    await at(5);
    check((await page.locator('.tl-hand .ph-ne').count()) === 1, "you took Cu Đơ's Né");
    await page.locator('.ph-actions .primary').click();
    await at(6);
    await page.locator('.ph-burst').waitFor().catch(() => {});
    await shot('6-bang');
    check((await page.locator('.ph-out-badge').count()) === 1, 'Cu Đơ blew up: you win');
    await page.getByRole('button', { name: /Chơi với máy/ }).click();
    check(await page.getByRole('button', { name: /Chia bài/ }).isVisible(), 'after the lesson, straight to a game against the computer');
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /** Pháo Tết online: two phones and a computer player in one room (needs `npm run server` too). */
  async phaoonline({ browser }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    const phone = async (name) => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: dark ? 'dark' : 'light' });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => {
        errors++;
        console.error(`${name}: ${e.message}`);
      });
      reportCrash(page, name);
      return { name, ctx, page };
    };
    const dang = await phone('Đăng');
    const lan = await phone('Lan');
    const save = (p, label) => p.page.screenshot({ path: path.join(outDir, `${label}.png`) });

    await dang.page.goto(BASE_URL);
    await dang.page.getByRole('button', { name: /Vào chơi/ }).click();
    await dang.page.locator('.hub-game', { hasText: 'Pháo Tết' }).click();
    await dang.page.getByRole('button', { name: /Chơi online/ }).click();
    await dang.page.getByRole('button', { name: 'Tạo phòng' }).first().click();
    await dang.page.getByPlaceholder('Tên').fill('Đăng');
    await dang.page.locator('form').getByRole('button', { name: 'Tạo phòng' }).click();
    const code = (await dang.page.locator('.room-code').textContent()).trim();
    check((await dang.page.locator('.lobby-title').textContent()).includes('Pháo Tết'), `a Pháo Tết room is created (${code})`);
    await lan.page.goto(`${BASE_URL}?room=${code}`);
    await lan.page.waitForSelector('.lobby-seat');
    await lan.page.getByPlaceholder('Tên').fill('Lan');
    await lan.page.getByRole('button', { name: 'Vào phòng' }).click();
    await lan.page.waitForSelector('.badge-you');
    await dang.page.getByRole('button', { name: 'Thêm máy chơi cùng' }).click();
    await dang.page.waitForFunction(() => document.querySelectorAll('.lobby-seat').length === 3);
    await dang.page.getByRole('button', { name: /Bắt đầu ván/ }).click();
    for (const p of [dang, lan]) await p.page.waitForSelector('.tl-hand .phcard');
    const counts = await Promise.all([dang, lan].map((p) => p.page.locator('.tl-hand .phcard').count()));
    check(counts.every((n) => n === 6), 'each phone is dealt a bucket and five cards of its own');

    // What a phone without a seat receives: counts for hands and the deck, no shuffle, no peek.
    const server = BASE_URL.includes('github.io') ? 'wss://dangopoly-server.danglayloi1.workers.dev' : 'ws://localhost:8787';
    const seen = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`${server}/room/${code}`);
      ws.onopen = () => ws.send(JSON.stringify({ t: 'look' }));
      ws.onerror = () => reject(new Error('could not reach the room'));
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.t !== 'room') return;
        ws.close();
        resolve(msg.room);
      };
    });
    const g = seen.phao;
    check(
      seen.kind === 'phao' && g.rngState === 0 && g.deck.length > 0 && g.deck.every((c) => c === -1) && g.players.every((p) => p.hand.every((c) => c === -1)) && g.peek === null,
      'a watcher receives counts for every hand and the deck, and nothing else',
    );
    await save(lan, 'table');

    const moves = { Đăng: 0, Lan: 0 };
    for (let step = 0; step < 600 && !(await dang.page.locator('.tl-over').count()); step++) {
      let moved = false;
      for (const p of [dang, lan]) {
        const hide = p.page.locator('.ph-hide');
        const draw = p.page.locator('.ph-actions .primary');
        if (await hide.count()) await hide.getByRole('button').first().click();
        else if (await draw.isEnabled().catch(() => false)) await draw.click();
        else continue;
        moves[p.name]++;
        moved = true;
        if (moves.Đăng + moves.Lan === 3) await save(dang, 'mid-game');
        await p.page.waitForTimeout(300);
      }
      if (!moved) await dang.page.waitForTimeout(300);
    }
    check(moves.Đăng > 0 || moves.Lan > 0, `the phones played their own turns (Đăng ${moves.Đăng}, Lan ${moves.Lan}); the bot played its own`);
    for (const p of [dang, lan]) await p.page.locator('.tl-over').waitFor({ timeout: 60_000 });
    const winners = await Promise.all([dang, lan].map((p) => p.page.locator('.ph-winner').textContent()));
    check(winners[0] === winners[1], `both phones show the same result ("${winners[0].trim()}")`);
    check((await lan.page.getByRole('button', { name: /Ván mới/ }).count()) === 0, 'only the host can deal again');
    await save(lan, 'game-over');
    await dang.page.getByRole('button', { name: /Ván mới/ }).click();
    for (const p of [dang, lan]) await p.page.locator('.screen-title', { hasText: 'Ván 2' }).waitFor({ timeout: 10_000 });
    check(true, 'the host deals again: Ván 2 on both phones');
    check(errors === 0, `no errors on any phone (${errors})`);
    await dang.ctx.close();
    await lan.ctx.close();
  },

  /** Xếp Chữ against three computer players: a blank, a first word across the lotus, then the bots play the game out. */
  async xepchu({ page, shot }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', (e) => {
      errors++;
      console.error(e.message);
    });
    await page.goto('about:blank');
    await page.goto(BASE_URL);
    await page.getByRole('button', { name: /Vào chơi/ }).click();
    const card = page.locator('.hub-game', { hasText: 'Xếp Chữ' });
    check(await card.isVisible(), 'the hub has a card for Xếp Chữ');
    await shot('hub');
    await card.click();
    await page.getByRole('button', { name: /Chơi với máy/ }).click();
    await page.getByPlaceholder('Tên bạn').fill('Đăng');
    await page.getByRole('button', { name: /Chia bài/ }).click();
    await page.waitForSelector('.xc-board');
    check((await page.locator('.xc-square').count()) === 169, 'a 13×13 board');
    check((await page.locator('.xc-rack-tile').count()) === 7, 'seven tiles on your rack');
    await page.waitForFunction(() => window.__xepchu);
    await page.waitForFunction(() => !document.querySelector('.tl-status')?.textContent?.includes('từ điển'), null, { timeout: 30_000 });
    await shot('board');

    // A blank as the C of CAT, across the lotus.
    await page.evaluate(() => {
      const g = window.__xepchu.get();
      window.__xepchu.set({ ...g, current: 0, players: g.players.map((p, i) => (i === 0 ? { ...p, rack: ['?', 'A', 'T', 'S', 'O', 'E', 'D'] } : p)) });
    });
    const square = (name) => page.locator(`.xc-square[aria-label^="${name}"]`).first();
    await page.locator('.xc-rack-tile').nth(0).click();
    await square('F7').click();
    await page.locator('.xc-letters').waitFor();
    await shot('blank-letter');
    await page.locator('.xc-letter', { hasText: /^C$/ }).click();
    await page.locator('.xc-rack-tile[aria-label="A"]').click();
    await square('G7').click();
    await page.locator('.xc-rack-tile[aria-label="T"]').click();
    await square('H7').click();
    const playButton = page.locator('.xc-actions .primary');
    const label = (await playButton.textContent()).trim();
    check(/4 điểm/.test(label), `the button shows the score before playing ("${label}")`);
    await shot('cat-placed');
    await playButton.click();
    await page.waitForFunction(() => window.__xepchu.get().scores[0] === 4);
    check(true, 'CAT with a blank C on the lotus scores 4 (0 + 1 + 1, doubled)');

    // A word that isn't one is refused before playing.
    await page.waitForFunction(() => window.__xepchu.get().current === 0, null, { timeout: 60_000 });
    await shot('bots-played');
    let passes = 0;
    for (let step = 0; step < 600 && !(await page.locator('.tl-over').count()); step++) {
      const mine = await page.evaluate(() => {
        const g = window.__xepchu.get();
        return g.phase === 'playing' && g.current === 0;
      });
      if (mine) {
        await page.getByRole('button', { name: 'Bỏ lượt' }).click();
        passes++;
      } else await page.waitForTimeout(300);
    }
    await page.locator('.tl-over').waitFor({ timeout: 300_000 });
    const filled = await page.evaluate(() => window.__xepchu.get().board.filter(Boolean).length);
    check(filled > 20, `the bots filled ${filled} squares with words`);
    const winner = (await page.locator('.xc-winner').textContent()).trim();
    check(/thắng ván/.test(winner), `the game ends with a winner ("${winner}"), after ${passes} passes of yours`);
    await shot('game-over');
    await page.getByRole('button', { name: /Ván mới/ }).click();
    await page.locator('.screen-title', { hasText: 'Ván 2' }).waitFor();
    check(true, 'a new game is dealt (Ván 2)');
    await page.getByRole('button', { name: /Quay lại|←/ }).first().click();
    check(await page.getByRole('button', { name: /Chơi với máy/ }).isVisible(), "leaving goes back to Xếp Chữ's menu");
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /** Xếp Chữ's tutorial, followed step by step with real taps (and one wrong move). */
  async xepchulesson({ page, shot }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    page.on('pageerror', (e) => {
      errors++;
      console.error(e.message);
    });
    const at = (n) => page.locator('.lesson-step', { hasText: `Bước ${n}/` }).waitFor({ timeout: 20_000 });
    const square = (name) => page.locator(`.xc-square[aria-label^="${name}"]`).first();
    const tile = (letter) => page.locator(`.xc-rack-tile[aria-label="${letter}"]`).first();
    const lay = async (pairs) => {
      for (const [letter, name] of pairs) {
        await tile(letter).click();
        await square(name).click();
      }
      await page.locator('.xc-actions .primary').click();
    };
    await page.goto('about:blank');
    await page.goto(BASE_URL);
    await page.getByRole('button', { name: /Vào chơi/ }).click();
    await page.locator('.hub-game', { hasText: 'Xếp Chữ' }).click();
    await page.getByRole('button', { name: /Hướng dẫn chơi/ }).click();
    await page.locator('.lesson-bubble').waitFor({ timeout: 30_000 });
    await shot('1-intro');
    await page.getByRole('button', { name: /Tiếp/ }).click();
    await at(2);
    check((await page.locator('.xc-square.glow').count()) === 3, 'the lesson points at three squares across the lotus');
    // DOT instead of CAT: a real word, but not the step's move.
    await lay([
      ['D', 'F7'],
      ['O', 'G7'],
      ['T', 'H7'],
    ]);
    await page.locator('.lesson-wrong').waitFor();
    check((await page.locator('.xc-square.pending').count()) === 0 && (await page.locator('.xc-rack-tile.used').count()) === 0, "a move the step doesn't ask for is refused, and the tiles go back to the rack");
    await lay([
      ['C', 'F7'],
      ['A', 'G7'],
      ['T', 'H7'],
    ]);
    await at(3);
    await page.waitForFunction(() => document.querySelectorAll('.xc-square.filled').length === 5);
    check(true, 'Cu Đơ answers with HAT by himself');
    await shot('3-hat');
    await lay([['S', 'I7']]);
    await at(4);
    await lay([['O', 'H8']]);
    await at(5);
    const scores = await page.locator('.xc-score-points').allTextContents();
    check(scores[0].trim() === '24', `your score is 10 + 6 + 8 = 24 (${scores[0].trim()})`);
    await shot('5-done');
    await page.getByRole('button', { name: /Chơi với máy/ }).click();
    check(await page.getByRole('button', { name: /Chia bài/ }).isVisible(), 'after the lesson, straight to a game against the computer');
    check(errors === 0, `no errors on the page (${errors})`);
  },

  /** Xếp Chữ online: two phones and a computer player in one room (needs `npm run server` too). */
  async xepchuonline({ browser }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    const phone = async (name) => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: dark ? 'dark' : 'light' });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => {
        errors++;
        console.error(`${name}: ${e.message}`);
      });
      reportCrash(page, name);
      return { name, ctx, page };
    };
    const dang = await phone('Đăng');
    const lan = await phone('Lan');
    const save = (p, label) => p.page.screenshot({ path: path.join(outDir, `${label}.png`) });

    await dang.page.goto(BASE_URL);
    await dang.page.getByRole('button', { name: /Vào chơi/ }).click();
    await dang.page.locator('.hub-game', { hasText: 'Xếp Chữ' }).click();
    await dang.page.getByRole('button', { name: /Chơi online/ }).click();
    await dang.page.getByRole('button', { name: 'Tạo phòng' }).first().click();
    await dang.page.getByPlaceholder('Tên').fill('Đăng');
    await dang.page.locator('form').getByRole('button', { name: 'Tạo phòng' }).click();
    const code = (await dang.page.locator('.room-code').textContent()).trim();
    check((await dang.page.locator('.lobby-title').textContent()).includes('Xếp Chữ'), `a Xếp Chữ room is created (${code})`);
    await lan.page.goto(`${BASE_URL}?room=${code}`);
    await lan.page.waitForSelector('.lobby-seat');
    await lan.page.getByPlaceholder('Tên').fill('Lan');
    await lan.page.getByRole('button', { name: 'Vào phòng' }).click();
    await lan.page.waitForSelector('.badge-you');
    await dang.page.getByRole('button', { name: 'Thêm máy chơi cùng' }).click();
    await dang.page.waitForFunction(() => document.querySelectorAll('.lobby-seat').length === 3);
    await dang.page.getByRole('button', { name: /Bắt đầu ván/ }).click();
    for (const p of [dang, lan]) await p.page.waitForSelector('.xc-rack-tile');
    const counts = await Promise.all([dang, lan].map((p) => p.page.locator('.xc-rack-tile').count()));
    check(counts.every((n) => n === 7), 'each phone shows its own seven tiles');

    // What a phone without a seat receives: tile counts, no racks, no bag, no shuffle.
    const server = BASE_URL.includes('github.io') ? 'wss://dangopoly-server.danglayloi1.workers.dev' : 'ws://localhost:8787';
    const seen = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`${server}/room/${code}`);
      ws.onopen = () => ws.send(JSON.stringify({ t: 'look' }));
      ws.onerror = () => reject(new Error('could not reach the room'));
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.t !== 'room') return;
        ws.close();
        resolve(msg.room);
      };
    });
    const g = seen.xepchu;
    check(
      seen.kind === 'xepchu' && g.rngState === 0 && g.bag.length > 0 && g.bag.every((t) => t === '#') && g.players.every((p) => p.rack.length === 7 && p.rack.every((t) => t === '#')),
      'a watcher receives how many tiles everyone holds, and nothing else',
    );
    await save(lan, 'table');

    // The people pass; the computer player builds the board on both phones.
    const moves = { Đăng: 0, Lan: 0 };
    for (let step = 0; step < 900 && !(await dang.page.locator('.tl-over').count()); step++) {
      let moved = false;
      for (const p of [dang, lan]) {
        const pass = p.page.getByRole('button', { name: 'Bỏ lượt' });
        if (!(await pass.isEnabled().catch(() => false))) continue;
        await pass.click();
        moves[p.name]++;
        moved = true;
        if (moves.Đăng + moves.Lan === 4) await save(dang, 'mid-game');
        await p.page.waitForTimeout(250);
      }
      if (!moved) await dang.page.waitForTimeout(300);
    }
    for (const p of [dang, lan]) await p.page.locator('.tl-over').waitFor({ timeout: 300_000 });
    const boards = await Promise.all([dang, lan].map((p) => p.page.locator('.xc-square.filled').count()));
    check(boards[0] === boards[1] && boards[0] > 10, `both phones show the same board (${boards[0]} squares filled by the bot)`);
    const winners = await Promise.all([dang, lan].map((p) => p.page.locator('.xc-winner').textContent()));
    check(winners[0] === winners[1], `both phones show the same result ("${winners[0].trim()}")`);
    check((await lan.page.getByRole('button', { name: /Ván mới/ }).count()) === 0, 'only the host can deal again');
    await save(lan, 'game-over');
    await dang.page.getByRole('button', { name: /Ván mới/ }).click();
    for (const p of [dang, lan]) await p.page.locator('.screen-title', { hasText: 'Ván 2' }).waitFor({ timeout: 10_000 });
    check(true, 'the host deals again: Ván 2 on both phones');
    check(errors === 0, `no errors on any phone (${errors})`);
    await dang.ctx.close();
    await lan.ctx.close();
  },

  /** Places owned by players with two-color choices: the strip on the board and the dot on the card show both. */
  async ownercolors({ page, shot, startGame, setup }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    await startGame(['Đăng', 'Lan', 'Minh']);
    await setup((game) => {
      game.players[0].color = 'redGold';
      game.players[1].color = 'seaSand';
      game.players[2].color = 'green';
      for (const [space, owner] of [[1, 0], [3, 0], [6, 1], [8, 1], [9, 1], [11, 2], [13, 2], [21, 0], [24, 1], [31, 0], [34, 2]]) {
        game.ownership[space] = { owner, houses: 0, mortgaged: false };
      }
    });
    const mark = (space) => page.locator(`[data-space="${space}"] .owner-mark`).evaluate((el) => getComputedStyle(el).backgroundImage);
    const twoColour = await mark(1);
    const oneColour = await mark(11);
    check(/gradient/.test(twoColour) && twoColour.includes('224, 177, 58'), `a two-color owner's strip shows both colors (${twoColour.slice(0, 60)}…)`);
    check(!/224, 177, 58/.test(oneColour), 'a one-color owner\'s strip stays one color');
    await shot('board');
    await page.locator('[data-space="21"]').click();
    const dot = await page.locator('.owner-dot').evaluate((el) => el.style.background);
    check(/gradient/.test(dot), 'the place card\'s owner dot is split in two');
    await shot('place-card');
    await page.keyboard.press('Escape');

    // The game ends: the wealth chart and the picture to share show both colors too.
    await setup((game) => {
      game.worth = [
        [15e6, 15e6, 15e6],
        [17e6, 14e6, 13e6],
        [16e6, 18e6, 11e6],
        [21e6, 17e6, 9e6],
        [24e6, 16e6, 8e6],
      ];
      game.phase = { kind: 'gameOver', winner: 0 };
      game.endReason = 'lastStanding';
    });
    // The summary opens by itself when a game ends.
    await page.locator('dialog.summary-dialog .worth-chart').waitFor({ timeout: 10_000 });
    const dashes = await page.locator('.worth-chart polyline[stroke-dasharray]').count();
    check(dashes === 2, `on the chart, the two two-color players' lines are dashed with their second color (${dashes})`);
    await page.locator('.worth-chart').screenshot({ path: path.join(outDir, 'chart.png') });
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Lưu ảnh/ }).click()]);
    await download.saveAs(path.join(outDir, 'summary-picture.png'));
    check(true, 'the picture to share is drawn');
  },

  /** Every drawn icon in every theme, side by side, to spot lines that vanish into a fill (dev server only). */
  async iconsheet({ page }) {
    const source = await readFile(new URL('../src/ui/icons.tsx', import.meta.url), 'utf8');
    const union = source.match(/export type IconName =([\s\S]*?);/)[1];
    const names = [...union.matchAll(/'(\w+)'/g)].map((m) => m[1]);
    await page.goto(BASE_URL);
    for (const theme of ['light', 'dark', 'tet', 'cham', 'contrast']) {
      await page.evaluate(
        async ({ names, theme }) => {
          // The dev server's own modules: the same drawings the game uses.
          const { Icon } = await import('/dangopoly/src/ui/icons.tsx');
          const { createElement } = (await import('/dangopoly/node_modules/.vite/deps/react.js')).default; // these two are CommonJS packages
          const { createRoot } = (await import('/dangopoly/node_modules/.vite/deps/react-dom_client.js')).default;
          document.documentElement.dataset.theme = theme;
          document.body.innerHTML = '<div id="sheet" style="display:grid;grid-template-columns:repeat(9,1fr);gap:8px;padding:12px;background:var(--bg);color:var(--text)"></div>';
          const cell = (name) =>
            createElement(
              'div',
              { key: name, style: { display: 'grid', placeItems: 'center', gap: 2, padding: 6, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 11 } },
              createElement(Icon, { name, size: 56 }),
              name,
            );
          createRoot(document.getElementById('sheet')).render(names.map(cell));
        },
        { names, theme },
      );
      await page.waitForTimeout(300);
      await page.locator('#sheet').screenshot({ path: path.join(outDir, `icons-${theme}.png`) });
      console.log(`saved icons-${theme}.png (${names.length} icons)`);
      await page.reload();
    }
  },

  /** The tokens, the reaction stickers and the things to throw (needs `npm run server` too). */
  async icons({ browser }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    const phone = async (name) => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: dark ? 'dark' : 'light' });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => {
        errors++;
        console.error(`${name}: ${e.message}`);
      });
      reportCrash(page, name);
      return { name, ctx, page };
    };
    const dang = await phone('Đăng');
    const lan = await phone('Lan');
    const save = (p, label) => p.page.screenshot({ path: path.join(outDir, `${label}.png`) });

    // All the tokens in the lobby's picker; Đăng takes a new one, so it's on the board later.
    await openFromMenu(dang.page, /Chơi online/);
    await dang.page.getByRole('button', { name: 'Tạo phòng' }).first().click();
    await dang.page.getByPlaceholder('Tên').fill('Đăng');
    const picker = dang.page.locator('.token-picker');
    check((await picker.locator('.token-choice').count()) === 16, 'sixteen tokens to choose from, the meme ones too');
    await picker.scrollIntoViewIfNeeded();
    await picker.screenshot({ path: path.join(outDir, 'tokens.png') });
    await picker.getByRole('radio', { name: /cháo lươn/ }).click();
    await dang.page.locator('form').getByRole('button', { name: 'Tạo phòng' }).click();
    const code = (await dang.page.locator('.room-code').textContent()).trim();
    await lan.page.goto(`${BASE_URL}?room=${code}`);
    await lan.page.waitForSelector('.lobby-seat');
    await lan.page.getByPlaceholder('Tên').fill('Lan');
    await lan.page.locator('.token-picker').getByRole('radio', { name: /Heo đất/ }).click();
    await lan.page.getByRole('button', { name: 'Vào phòng' }).click();
    await dang.page.waitForFunction(() => document.querySelectorAll('.lobby-seat').length === 2);
    await save(lan, 'lobby');
    await dang.page.getByRole('radio', { name: /Theo thứ tự/ }).click();
    await dang.page.getByRole('button', { name: /Bắt đầu ván/ }).click();
    for (const p of [dang, lan]) await p.page.waitForSelector('.board');
    await lan.page.waitForTimeout(600);
    await save(lan, 'tokens-on-the-board');

    // The sticker palette; a sticker reaches the other phone.
    const open = () => lan.page.getByRole('button', { name: 'Thả cảm xúc' }).click();
    await open();
    check((await lan.page.locator('.sticker-choice').count()) === 8, 'eight stickers in the palette');
    await save(lan, 'palette');
    const words = await lan.page.locator('.sticker-choice').evaluateAll((list) => list.map((b) => b.title));
    for (const word of words) {
      if (word !== words[0]) await open();
      const shown = dang.page.locator('.sticker-bubble', { hasText: word }).waitFor({ timeout: 6_000 });
      await lan.page.locator(`.sticker-choice[title="${word}"]`).click();
      await shown;
      await lan.page.waitForTimeout(1300); // at most one reaction every 1.2 s
    }
    check(true, `every sticker pops up on the other phone (${words.join(', ')})`);
    await save(dang, 'sticker-on-another-phone');

    // Each new thing, thrown at Đăng; the server allows one every 3 seconds.
    for (const [item, hit] of [['Trứng thối', 'Thối quá'], ['Chai nước mắm', 'Mặn chát'], ['Con gà', 'Cục ta'], ['Nón lá', 'Vèo']]) {
      await lan.page.waitForTimeout(3100);
      await open();
      await lan.page.getByRole('button', { name: `Ném ${item}` }).click();
      const landed = dang.page.locator('.fx-throw-hit', { hasText: hit }).waitFor({ timeout: 8_000 });
      await lan.page.locator('.throw-target', { hasText: 'Đăng' }).click();
      await landed;
      const word = dang.page.locator('.fx-throw-hit');
      const seen = [await word.boundingBox()];
      await dang.page.waitForTimeout(300);
      seen.push(await word.boundingBox());
      await save(dang, `thrown-${item}`);
      const onScreen = seen.every((box) => box && box.x >= 0 && box.x + box.width <= 390);
      check(onScreen, `${item} flies across and lands: "${hit}", with the word on screen (${seen.map((box) => box && Math.round(box.x)).join(', ')})`);
    }

    check(errors === 0, `no errors on any phone (${errors})`);
    await dang.ctx.close();
    await lan.ctx.close();
  },

  /** Online with computer players: the host adds them, the room server plays them (needs `npm run server` too). */
  async onlinebots({ browser }) {
    const check = (ok, what) => console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    let errors = 0;
    const phone = async (name) => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => {
        errors++;
        console.error(`${name}: ${e.message}`);
      });
      reportCrash(page, name);
      return { name, ctx, page };
    };
    const dang = await phone('Đăng');
    const lan = await phone('Lan');
    const save = (p, label) => p.page.screenshot({ path: path.join(outDir, `${label}.png`) });
    const seats = (p) => p.page.locator('.lobby-seat');

    // Đăng hosts, and adds computer players: he picks their levels and can take one out.
    await openFromMenu(dang.page, /Chơi online/);
    await dang.page.getByRole('button', { name: 'Tạo phòng' }).first().click();
    await dang.page.getByPlaceholder('Tên').fill('Đăng');
    await dang.page.locator('form').getByRole('button', { name: 'Tạo phòng' }).click();
    const code = (await dang.page.locator('.room-code').textContent()).trim();
    const addBot = dang.page.getByRole('button', { name: 'Thêm máy chơi cùng' });
    await addBot.click();
    await seats(dang).nth(1).waitFor();
    await addBot.click();
    await seats(dang).nth(2).waitFor();
    check((await seats(dang).count()) === 3, 'the host adds two computer players');
    await seats(dang).nth(1).getByRole('radio', { name: 'Khó' }).click();
    await seats(dang).nth(1).getByRole('radio', { name: 'Khó', checked: true }).waitFor();
    check(true, "the host changes a computer player's level");
    await save(dang, 'lobby-host');
    await seats(dang).nth(2).getByRole('button', { name: /Bỏ người chơi/ }).click();
    await dang.page.waitForFunction(() => document.querySelectorAll('.lobby-seat').length === 2);
    check(true, 'the host takes one out again');

    // Lan joins from the link and sees the computer player, without the host's controls.
    await lan.page.goto(`${BASE_URL}?room=${code}`);
    await lan.page.waitForSelector('.lobby-seat');
    await lan.page.getByPlaceholder('Tên').fill('Lan');
    await lan.page.getByRole('button', { name: 'Vào phòng' }).click();
    await lan.page.waitForSelector('.badge-you');
    check((await lan.page.locator('.lobby-seat .badge-bot').textContent()).includes('Khó') && (await lan.page.locator('.lobby-bot-level').count()) === 0, 'a friend sees the computer player and its level, but not the controls');
    await dang.page.waitForFunction(() => document.querySelectorAll('.lobby-seat').length === 3);
    await save(lan, 'lobby-friend');

    await dang.page.getByRole('radio', { name: /Theo thứ tự/ }).click();
    await dang.page.getByRole('button', { name: /Bắt đầu ván/ }).click();
    for (const p of [dang, lan]) await p.page.waitForSelector('.board');

    const panelButtons = (p) => p.page.locator('.action-panel .action-buttons button');
    const logText = (p) => p.page.locator('.game-log').textContent();
    const botName = await lan.page.locator('.player-card', { hasText: /Khó/ }).first().textContent().then((text) => ['Cu Đơ', 'Nhút', 'Hến', 'Bưởi'].find((n) => text.includes(n)));
    const press = async (p, word) => panelButtons(p).filter({ hasText: word }).first().click({ timeout: 15_000 });
    /** Plays this person's turn until it passes on. */
    const playTurn = async (p) => {
      for (let i = 0; i < 12; i++) {
        await p.page.waitForSelector('.board[data-busy="false"]', { timeout: 30_000 });
        const labels = await panelButtons(p).allTextContents();
        if (labels.length === 0) return;
        const word = ['Gieo', 'Bỏ qua', 'Trả', 'Nộp', 'Kết thúc'].find((w) => labels.some((l) => l.includes(w)));
        if (!word) throw new Error(`no button to press in: ${labels.join(' | ')}`);
        await press(p, word);
        await p.page.waitForTimeout(250);
        if (word === 'Kết thúc') return;
      }
    };

    // Seats stay in the order they were taken: Đăng, the computer player, Lan. The room plays it by itself.
    await playTurn(dang);
    await dang.page.locator('.action-panel', { hasText: botName }).waitFor({ timeout: 15_000 });
    check((await panelButtons(dang).count()) === 0 && (await panelButtons(lan).count()) === 0, `during ${botName}'s turn no phone has buttons`);
    await save(dang, 'bot-thinking');
    await dang.page.waitForFunction((name) => document.querySelector('.game-log')?.textContent.includes(`${name} gieo`) || document.querySelector('.game-log')?.textContent.includes(`của ${name}`), botName, { timeout: 30_000 });
    check(true, `the room rolls for ${botName}, with nobody pressing anything`);
    await panelButtons(lan).first().waitFor({ timeout: 60_000 });
    await lan.page.waitForSelector('.board[data-busy="false"]', { timeout: 30_000 });
    check((await logText(dang)) === (await logText(lan)), `${botName} finishes its turn, it passes to Lan, and both phones show the same game`);
    await save(lan, 'after-bot-turn');

    // Next round: Lan and Đăng play, and everyone leaves right as the computer player's turn starts.
    await playTurn(lan);
    await panelButtons(dang).first().waitFor({ timeout: 30_000 });
    await playTurn(dang);
    await Promise.all([dang.page.close(), lan.page.close()]);
    await new Promise((resolve) => setTimeout(resolve, 8_000));
    // A plain connection, to read what the room holds at the very moment someone arrives.
    const server = BASE_URL.includes('github.io') ? 'wss://dangopoly-server.danglayloi1.workers.dev' : 'ws://localhost:8787';
    const onReturn = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`${server}/room/${code}`);
      ws.onopen = () => ws.send(JSON.stringify({ t: 'look' }));
      ws.onerror = () => reject(new Error('could not reach the room'));
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.t !== 'room') return;
        ws.close();
        resolve(msg.room.game);
      };
    });
    check(onReturn.current === 1, `with everyone gone ${botName} waits: it is still its turn after 8 seconds (${onReturn.phase.kind})`);
    dang.page = await dang.ctx.newPage();
    await dang.page.goto(`${BASE_URL}?room=${code}`);
    await dang.page.waitForSelector('.board', { timeout: 20_000 });

    // It carries on once someone is back, and the turn reaches Lan, who is away: the game waits for her.
    await dang.page.waitForFunction((name) => {
      const panel = document.querySelector('.action-panel')?.textContent ?? '';
      return panel.includes('Lan') && !panel.includes(name);
    }, botName, { timeout: 60_000 });
    check(true, `once someone is back, ${botName} carries on and the turn passes to Lan`);
    lan.page = await lan.ctx.newPage();
    await lan.page.goto(`${BASE_URL}?room=${code}`);
    await panelButtons(lan).first().waitFor({ timeout: 30_000 });
    check(true, 'Lan comes back to her own seat and can play on');

    check(errors === 0, `no errors on any phone (${errors})`);
    await dang.ctx.close();
    await lan.ctx.close();
  },

  async online({ browser }) {
    let failed = 0;
    const check = (ok, what) => {
      if (!ok) failed++;
      console.log(`${ok ? 'CHECK OK' : 'CHECK FAILED'}: ${what}`);
    };
    let errors = 0;
    const phoneOptions = {
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      colorScheme: dark ? 'dark' : 'light',
    };
    const openPhone = async (name, context) => {
      const ctx = context ?? (await browser.newContext(phoneOptions));
      const page = await ctx.newPage();
      page.on('pageerror', (e) => {
        errors++;
        console.error(`${name}: ${e.message}`);
      });
      reportCrash(page, name);
      return { name, ctx, page };
    };
    const phones = [await openPhone('Đăng'), await openPhone('Lan'), await openPhone('Minh')];
    const [dang, lan, minh] = phones;
    const button = (p, name) => p.page.getByRole('button', { name }).first();

    // Each phone's screen, side by side, with its owner's name underneath.
    let count = 0;
    const together = async (label) => {
      for (const p of phones) await p.page.waitForTimeout(150);
      const pics = [];
      for (const p of phones) pics.push((await p.page.screenshot()).toString('base64'));
      const sheet = await browser.newPage({ viewport: { width: 3 * 390 + 4 * 24, height: 844 + 72 } });
      await sheet.setContent(`<body style="margin:0;padding:24px;display:flex;gap:24px;background:#3a2e26;font:700 20px system-ui;color:#f3e7cc">${pics
        .map((b, i) => `<figure style="margin:0;text-align:center"><img src="data:image/png;base64,${b}" style="width:390px;height:844px;border-radius:18px;display:block"><figcaption style="margin-top:10px">📱 ${phones[i].name}</figcaption></figure>`)
        .join('')}</body>`);
      const file = path.join(outDir, `${String(++count).padStart(2, '0')}-${label}.png`);
      await sheet.screenshot({ path: file });
      await sheet.close();
      console.log('saved', file);
    };

    // Đăng creates the room.
    await openFromMenu(dang.page, /Chơi online/);
    await button(dang, 'Tạo phòng').click();
    await dang.page.getByPlaceholder('Tên').waitFor();
    check(!dang.page.url().includes('room='), 'no room link in the address before the room exists');
    await dang.page.getByPlaceholder('Tên').fill('Đăng');
    await dang.page.locator('form').getByRole('button', { name: 'Tạo phòng' }).click();
    const code = (await dang.page.locator('.room-code').textContent()).trim();
    check(/^[A-Z2-9]{6}$/.test(code), `a room is created (${code})`);
    await dang.page.waitForURL((url) => url.search === `?room=${code}`);
    check(true, 'once it exists, the address is the room link');

    // Lan finds the room in the public room list and joins from there; Minh opens the link.
    await openFromMenu(lan.page, /Chơi online/);
    const listed = lan.page.locator('.room-row').filter({ hasText: code });
    await listed.waitFor({ timeout: 20_000 });
    const listedText = await listed.textContent();
    check(/Phòng của Đăng/.test(listedText) && /Đang chờ/.test(listedText) && /1\/4/.test(listedText), `the new room shows in the room list (${listedText.trim()})`);
    await listed.getByRole('button', { name: 'Vào' }).click();
    await lan.page.waitForURL((url) => url.search === `?room=${code}`);
    for (const p of [lan, minh]) {
      if (p === minh) await p.page.goto(`${BASE_URL}?room=${code}`);
      await p.page.waitForSelector('.lobby-seat');
      await p.page.getByPlaceholder('Tên').fill(p.name);
      await button(p, 'Vào phòng').click();
      await p.page.waitForSelector('.badge-you');
    }
    await dang.page.waitForFunction(() => document.querySelectorAll('.lobby-seat').length === 3);
    check(true, 'Lan (from the list) and Minh (from the link) join; everyone sees 3 players');
    await together('lobby');

    // Đăng types his own starting money, then starts; the server rolls for who goes first and every
    // phone shows the same dice.
    await dang.page.locator('.cash-field input').fill('12');
    await button(dang, /Bắt đầu ván/).click();
    for (const p of phones) await p.page.waitForSelector('.first-turn-dialog');
    const order = await Promise.all(phones.map((p) => p.page.locator('.first-turn-order').textContent()));
    check(order.every((o) => o === order[0]), `every phone shows the same playing order (${order[0]})`);
    await together('who-goes-first');
    for (const p of phones) await button(p, /Vào chơi/).click();

    // Hoa isn't playing: she finds the game in the room list and watches it.
    const hoa = await openPhone('Hoa');
    await openFromMenu(hoa.page, /Chơi online/);
    const playing = hoa.page.locator('.room-row').filter({ hasText: code });
    await playing.filter({ hasText: 'Đang chơi' }).waitFor({ timeout: 20_000 });
    check(true, 'the room list shows the game as being played');
    await playing.getByRole('button', { name: /Xem/ }).click();
    await hoa.page.waitForSelector('.board');
    await hoa.page.locator('.spectator-note').waitFor();
    check((await hoa.page.locator('.action-panel .action-buttons button').count()) === 0, 'a watcher sees the game, with no buttons');
    await dang.page.locator('.room-chip-watchers').waitFor({ timeout: 10_000 });
    check((await dang.page.locator('.room-chip-watchers').textContent()).includes('1'), 'the players see that 1 person is watching');
    await hoa.page.screenshot({ path: path.join(outDir, 'watcher.png') });
    await hoa.ctx.close();
    await dang.page.locator('.room-chip-watchers').waitFor({ state: 'detached', timeout: 10_000 });
    check(true, 'when the watcher leaves, the count goes away');
    for (const p of phones) await p.page.waitForSelector('.board[data-busy="false"]');
    const cash = await Promise.all(phones.map((p) => p.page.locator('.player-card .player-cash').allTextContents()));
    check(cash.flat().every((c) => c === '12tr'), `everyone starts with the amount the host typed (${cash[0].join(', ')})`);

    // Whose phone has buttons right now (once the board has settled)?
    // Over the internet the phones get each move a moment apart, so first wait until all of them
    // show the same game: boards settled and the same history. (Not the turn banner: it says
    // "your turn" on one phone and the player's name on the others.)
    const inStep = async () => {
      const shown = (p) => p.page.locator('.game-log').textContent();
      for (let tries = 0; tries < 100; tries++) {
        for (const p of phones) await p.page.waitForSelector('.board[data-busy="false"]', { timeout: 10_000 });
        const states = await Promise.all(phones.map(shown));
        if (states.every((st) => st === states[0])) return;
        await phones[0].page.waitForTimeout(100);
      }
      throw new Error('the phones never showed the same game');
    };
    const withButtons = async () => {
      await inStep();
      const has = [];
      for (const p of phones) if (await p.page.locator('.action-panel .action-buttons button').count()) has.push(p);
      return has;
    };

    // A trade offer from the first player: it pops up only on the other player's phone.
    let [mover] = await withButtons();
    const partner = phones.find((p) => p !== mover);
    await button(mover, /Giao dịch/).click();
    await mover.page.locator('.partner', { hasText: partner.name }).click();
    await mover.page.locator('dialog.trade-dialog .trade-cash input').first().fill('1tr');
    await button(mover, new RegExp(`Gửi đề nghị cho ${partner.name}`)).click();
    await partner.page.waitForSelector('.trade-offer .action-buttons');
    const onlyPartner = (await withButtons()).map((p) => p.name);
    check(onlyPartner.length === 1 && onlyPartner[0] === partner.name, `only ${partner.name}'s phone can answer the offer`);
    await together('trade-offer');
    await button(partner, /Đồng ý/).click();

    // A few turns, always pressed on the phone that has the buttons.
    // When a move lands the panel changes size and the pressed button goes away, so Playwright
    // sometimes times out on a click that did go through. Count it when the log moved on.
    const press = async (p, locator) => {
      const log = p.page.locator('.game-log');
      const before = await log.textContent();
      try {
        await locator.click({ timeout: 15_000 });
      } catch (error) {
        if ((await log.textContent()) !== before) {
          console.log(`note: ${p.name}'s click went through, although Playwright timed out`);
          return;
        }
        throw error;
      }
    };
    const prefer =['Mua', 'Gieo', 'Trả', 'Nộp', 'Kết thúc', 'Bỏ qua'];
    let oneAtATime = true;
    let othersSawRoll = null; // checked on the first roll: the other phones play the dice too
    for (let move = 0; move < 14; move++) {
      const has = await withButtons();
      if (has.length !== 1) oneAtATime = false;
      if (has.length === 0) break;
      const buttons = has[0].page.locator('.action-panel .action-buttons button');
      for (const word of prefer) {
        const b = buttons.filter({ hasText: word }).first();
        if (await b.count()) {
          const watch =
            word === 'Gieo' && othersSawRoll === null
              ? phones
                  .filter((p) => p !== has[0])
                  .map((p) => p.page.waitForSelector('.die-cube.rolling', { timeout: 5000 }).then(() => true, () => false))
              : null;
          await press(has[0], b);
          if (watch) othersSawRoll = (await Promise.all(watch)).every(Boolean);
          break;
        }
      }
      if (move === 1) await together('a-turn');
      await has[0].page.waitForTimeout(250);
    }
    check(oneAtATime, 'at every step exactly one phone has buttons');
    check(othersSawRoll === true, 'the other phones see the dice roll and the token hop, not just the result');

    // A quick reaction from Lan floats up on every phone.
    await button(lan, 'Thả cảm xúc').click();
    await lan.page.getByRole('button', { name: 'Răng rứa?' }).click();
    for (const p of phones) await p.page.locator('.reaction-bubble', { hasText: 'Răng rứa?' }).waitFor();
    check(true, "Lan's reaction shows on every phone");
    await together('reaction');

    // Lan throws a slipper at Đăng's token: it flies across every phone and lands with a "Bộp!".
    await button(lan, 'Thả cảm xúc').click();
    await lan.page.getByRole('button', { name: 'Ném Dép' }).click();
    // The "Bộp!" shows for about a second, so watch all three phones at once, from before the throw.
    const landed = phones.map((p) => p.page.locator('.fx-throw-hit', { hasText: 'Bộp!' }).waitFor({ timeout: 10_000 }));
    await lan.page.locator('.throw-target', { hasText: 'Đăng' }).click();
    await Promise.all(landed);
    check(true, 'a thrown slipper lands on Đăng’s token on every phone');
    await together('slipper');

    // Chat: Minh writes; Đăng sees a count on 💬 and opens it.
    await button(minh, 'Trò chuyện').click();
    await minh.page.getByPlaceholder('Nhắn gì đó…').fill('Đăng ơi, đổi Cảng Vũng Áng không?');
    await minh.page.getByRole('button', { name: 'Gửi' }).click();
    await dang.page.locator('.chat-unread', { hasText: '1' }).waitFor();
    check(true, "Đăng's 💬 button shows 1 unread message");
    // The message also floats up on the others' screens, like a reaction (not on the sender's).
    for (const p of [dang, lan]) await p.page.locator('.chat-bubble', { hasText: 'đổi Cảng Vũng Áng' }).waitFor();
    check((await minh.page.locator('.chat-bubble').count()) === 0, 'the message pops up on the other phones, not the sender’s');
    await together('chat-popup');
    // Only one of 😊 and 💬 is open at a time.
    await button(dang, 'Thả cảm xúc').click();
    await dang.page.locator('.reaction-palette').waitFor();
    await dang.page.getByRole('button', { name: /Trò chuyện/ }).click();
    await dang.page.locator('.chat-message', { hasText: 'đổi Cảng Vũng Áng' }).waitFor();
    check((await dang.page.locator('.reaction-palette').count()) === 0, 'opening the chat closes the reactions');
    check((await dang.page.locator('.chat-bubble').count()) === 0, 'and the message bubble goes away once the chat is open');
    await dang.page.getByPlaceholder('Nhắn gì đó…').fill('Răng rứa? Đưa 3tr đã 😂');
    await dang.page.getByRole('button', { name: 'Gửi' }).click();
    await minh.page.locator('.chat-message', { hasText: 'Đưa 3tr đã' }).waitFor();
    check(true, 'chat messages go both ways');
    await together('chat');
    await dang.page.locator('.chat-panel').getByRole('button', { name: 'Đóng' }).click();
    await minh.page.locator('.chat-panel').getByRole('button', { name: 'Đóng' }).click();

    // Lan's phone drops out; the others see it; she comes back to her seat from the link.
    await lan.page.close();
    await dang.page.waitForSelector('.badge-away');
    check(true, "the others see Lan's phone as offline");
    lan.page = (await openPhone('Lan', lan.ctx)).page;
    await lan.page.goto(`${BASE_URL}?room=${code}`);
    await lan.page.waitForSelector('.board');
    await dang.page.waitForFunction(() => !document.querySelector('.badge-away'));
    const lanSeat = await lan.page.locator('.player-card', { has: lan.page.locator('.badge-you') }).locator('.player-name').textContent();
    check(lanSeat.includes('Lan'), 'Lan comes back to her own seat from the link');
    await together('lan-back');

    check(errors === 0, `no errors on any phone (${errors})`);
    console.log(failed === 0 ? 'ALL ONLINE CHECKS PASSED' : `${failed} ONLINE CHECKS FAILED`);
  },
};

async function main() {
  const run = scenes[scene];
  if (!run) throw new Error(`Unknown scene "${scene}". Known: ${Object.keys(scenes).join(', ')}`);

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({
    ...(mobile
      ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
      : { viewport: { width: 1280, height: 860 } }),
    colorScheme: dark ? 'dark' : 'light',
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error('Page error:', error.message));
  reportCrash(page, 'The page');
  page.on('dialog', (dialog) => dialog.accept()); // answer "OK" to confirm() prompts

  let count = 0;
  const shot = async (name) => {
    await page.waitForTimeout(350); // let the screen settle (screens slide in for 0.26 s)
    const file = path.join(outDir, `${String(++count).padStart(2, '0')}-${name}.png`);
    await page.screenshot({ path: file, fullPage: mobile });
    console.log('saved', file);
  };
  const click = (name) => page.getByRole('button', { name }).first().click();
  const startGame = async (names, startingMillions = '15') => {
    await openFromMenu(page, /Chơi trên một máy/);
    const inputs = page.locator('.player-row input');
    while ((await inputs.count()) < names.length) await click(/Thêm người chơi/);
    for (const [i, name] of names.entries()) await inputs.nth(i).fill(name);
    await page.locator('.cash-field input').fill(startingMillions);
    await startInListedOrder(page);
    await page.waitForSelector('.board');
  };
  /** Changes the running game directly (dev-server helper), e.g. to hand out properties. */
  const setup = (change) =>
    page.evaluate((source) => {
      const hook = window.__dangopoly;
      if (!hook) throw new Error('Dev helper missing: run the dev server (npm run dev)');
      const game = structuredClone(hook.getGame());
      new Function('game', `(${source})(game)`)(game);
      hook.setGame(game);
    }, change.toString());

  /** Sends a game action directly (dev-server helper), e.g. a roll with chosen dice; waits for any animation. */
  const act = async (action, { wait = true } = {}) => {
    await page.evaluate((a) => window.__dangopoly.dispatch(a), action);
    await page.waitForTimeout(50);
    if (wait) await page.waitForSelector('.board[data-busy="false"]', { timeout: 10_000 });
  };
  const sounds = () => page.evaluate(() => [...(window.__dangopolySounds ?? [])]);

  try {
    await run({ page, shot, click, startGame, setup, act, sounds, browser, context });
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
