import { expect, test } from '@playwright/test';

const flightSelector = '[data-deal-flight]';
const seatSelector = '[data-deal-seat]';
const fullTableTimingCapMs = 1900;

async function openFixture(page: Parameters<typeof test>[0]['page']) {
  await page.goto('/table-deal-test.html');
  await expect(page.getByTestId('deal')).toBeVisible();
  // Measure the branded table after local fonts have settled; font swaps are
  // real geometry changes and intentionally cancel in-flight measurements.
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

test.describe('table deal animation in a narrow browser viewport', () => {
  test('shows no card face on any painted flight frame, then reveals the authorized hero destination', async ({ page }) => {
    await openFixture(page);
    await page.evaluate(() => {
      const samples = { frames: 0, violations: 0 };
      (window as any).dealFaceSamples = samples;
      const sample = () => {
        const flights = document.querySelectorAll('[data-deal-flight]');
        if (flights.length) {
          samples.frames++;
          if ([...flights].some(flight => flight.querySelector('.playing-card-front') || flight.textContent)) {
            samples.violations++;
          }
          const visibleFace = [...document.querySelectorAll<HTMLElement>('[data-testid="table"] [data-deal-seat] .playing-card-front')]
            .some(face => getComputedStyle(face).visibility !== 'hidden');
          if (visibleFace) samples.violations++;
        }
        (window as any).dealFaceFrame = requestAnimationFrame(sample);
      };
      (window as any).dealFaceFrame = requestAnimationFrame(sample);
    });
    await page.getByTestId('deal').click();
    await expect(page.locator(flightSelector)).toHaveCount(3);
    await expect(page.locator(flightSelector)).toHaveCount(0);
    const samples = await page.evaluate(() => {
      cancelAnimationFrame((window as any).dealFaceFrame);
      return (window as any).dealFaceSamples;
    });
    expect(samples.frames).toBeGreaterThan(0);
    expect(samples.violations).toBe(0);
    const table = page.getByTestId('table');
    await expect(table.locator('[data-deal-seat="hero"] .playing-card-front')).toHaveCount(1);
    await expect(table.locator('[data-deal-seat="hero"]')).toContainText('A');
    await expect(table.locator('[data-deal-seat^="opponent-"] .playing-card-front')).toHaveCount(0);
  });

  test('shared hero deal and draw flights stay face-down until their flags clear', async ({ page }) => {
    await openFixture(page);
    const card = page.getByTestId('interactive-card-0');
    await expect(card.locator('.playing-card-front')).toHaveCount(0);
    await expect(card.locator('.playing-card-back')).toHaveCount(1);
    await page.getByTestId('finish-card-flight').click();
    await expect(card.locator('.playing-card-front')).toHaveCount(1);
    await expect(card).toContainText('A');
    await page.getByTestId('draw-card-flight').click();
    await expect(card.locator('.playing-card-front')).toHaveCount(0);
    await expect(card.locator('.playing-card-back')).toHaveCount(1);
    await page.getByTestId('finish-card-flight').click();
    await expect(card.locator('.playing-card-front')).toHaveCount(1);
  });

  test('measures the deck and seats, preserves privacy, and restores destinations', async ({ page }) => {
    await openFixture(page);

    const geometry = await page.evaluate(() => {
      const table = document.querySelector<HTMLElement>('[data-testid="table"]')!;
      const deck = document.querySelector<HTMLElement>('[data-testid="deck"]')!;
      const seat = document.querySelector<HTMLElement>('[data-deal-seat="hero"]')!;
      const tableRect = table.getBoundingClientRect();
      const deckRect = deck.getBoundingClientRect();
      const seatRect = seat.getBoundingClientRect();
      return {
        deckCenter: {
          x: deckRect.left + deckRect.width / 2 - tableRect.left,
          y: deckRect.top + deckRect.height / 2 - tableRect.top,
        },
        heroCenter: {
          x: seatRect.left + seatRect.width / 2 - tableRect.left,
          y: seatRect.top + seatRect.height / 2 - tableRect.top,
        },
        viewport: { width: window.innerWidth, height: window.innerHeight },
      };
    });
    expect(geometry.viewport.width).toBe(375);
    await page.getByTestId('deal').click();
    await expect(page.locator(flightSelector)).toHaveCount(3);
    // Capture within one browser call: serial protocol assertions consumed the
    // flight's lifetime before the 380ms destination sample on slower runners.
    const sample = await page.evaluate(async selector => {
      const flights = [...document.querySelectorAll<HTMLElement>(selector)];
      const flight = flights[0];
      const table = document.querySelector<HTMLElement>('[data-testid="table"]')!;
      const hiddenSeats = ['hero', 'opponent-1'].map(id =>
        getComputedStyle(table.querySelector<HTMLElement>(`[data-deal-seat="${id}"]`)!).visibility);
      const flightGeometry = {
        left: parseFloat(flight.style.left), top: parseFloat(flight.style.top),
        hasFront: !!flight.querySelector('.playing-card-front'), hasBack: !!flight.querySelector('.playing-card-back'),
      };
      const flightKinds = flights.map(node => ({
        hasFront: !!node.querySelector('.playing-card-front'), hasBack: !!node.querySelector('.playing-card-back'),
        text: node.textContent ?? '',
      }));
      await new Promise(resolve => setTimeout(resolve, 380));
      const rect = flight.getBoundingClientRect();
      return { hiddenSeats, flightGeometry, flightKinds,
        heroFlightBox: flight.isConnected ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
        tableBox: table.getBoundingClientRect().toJSON() };
    }, flightSelector);
    expect(sample.hiddenSeats).toEqual(['hidden', 'hidden']);
    const { flightGeometry, flightKinds, heroFlightBox, tableBox } = sample;
    expect(flightGeometry.left).toBeCloseTo(geometry.deckCenter.x - 19, 0);
    expect(flightGeometry.top).toBeCloseTo(geometry.deckCenter.y - 27, 0);
    expect(flightGeometry.hasFront || flightGeometry.hasBack).toBe(true);

    expect(flightKinds.filter((flight) => flight.hasFront)).toHaveLength(0);
    expect(flightKinds.filter((flight) => flight.hasBack)).toHaveLength(3);
    expect(flightKinds.filter((flight) => flight.hasBack).every((flight) => flight.text === '')).toBe(true);

    expect(heroFlightBox).not.toBeNull();
    expect(tableBox).not.toBeNull();
    expect(heroFlightBox!.x + heroFlightBox!.width / 2 - tableBox!.x).toBeCloseTo(geometry.heroCenter.x, 0);
    expect(heroFlightBox!.y + heroFlightBox!.height / 2 - tableBox!.y).toBeCloseTo(geometry.heroCenter.y, 0);

    await page.getByTestId('interrupt').click();
    await expect(page.locator(flightSelector)).toHaveCount(0);
    await expect(page.getByTestId('table').locator(seatSelector).first()).toHaveCSS('visibility', 'visible');
  });

  test('restores destination visibility when the animator unmounts', async ({ page }) => {
    await openFixture(page);
    await page.getByTestId('deal').click();
    await expect(page.locator(flightSelector)).toHaveCount(3);
    await page.getByTestId('unmount').click();
    await expect(page.locator(flightSelector)).toHaveCount(0);
    await expect(page.getByTestId('table').locator(seatSelector)).toHaveCount(3);
    const restored = await page.getByTestId('table').locator(seatSelector).evaluateAll((seats) =>
      seats.every((seat) => getComputedStyle(seat).visibility === 'visible'),
    );
    expect(restored).toBe(true);
  });

  test('keeps shared CardHand cards selectable while their deal animation flag is active', async ({ page }) => {
    await openFixture(page);
    await expect(page.getByTestId('interactive-card-0').locator('.playing-card-front')).toHaveCount(0);
    await expect(page.getByTestId('interactive-card-0').locator('.playing-card-back')).toHaveCount(1);
    await page.getByTestId('interactive-card-0').locator('button').click();
    await expect(page.getByTestId('selected-cards')).toHaveText('0');
    await page.getByTestId('interactive-card-0').locator('button').click();
    await expect(page.getByTestId('selected-cards')).toHaveText('');
  });

  test('keeps a deal visible across same-phase authoritative updates', async ({ page }) => {
    await openFixture(page);
    await page.getByTestId('deal').click();
    await expect(page.locator(flightSelector)).toHaveCount(3);
    await page.getByTestId('same-phase-update').click();
    await expect(page.locator(flightSelector)).toHaveCount(3);
  });

  test('restores authoritative cards when the table resizes during a flight', async ({ page }) => {
    await openFixture(page);
    const table = page.getByTestId('table');
    const destination = table.locator('[data-deal-seat="opponent-2"]');
    const before = await destination.boundingBox();
    expect(before).not.toBeNull();

    await page.getByTestId('deal').click();
    await expect(page.locator(flightSelector)).toHaveCount(3);
    await expect(destination).toHaveCSS('visibility', 'hidden');
    const opponentFlights = page.locator(`${flightSelector}:nth-child(n+2)`);
    await expect(opponentFlights).toHaveCount(2);
    const markup = await opponentFlights.evaluateAll(flights =>
      flights.map(flight => flight.outerHTML.toLowerCase()),
    );
    for (const flight of markup) {
      expect(flight).not.toContain('king');
      expect(flight).not.toContain('hearts');
      expect(flight).not.toContain('opponent-');
    }
    expect(await opponentFlights.evaluateAll(flights =>
      flights.every(flight => flight.textContent === ''),
    )).toBe(true);

    await page.getByTestId('resize-table').click();
    await expect(table).toHaveCSS('width', '180px');
    const after = await destination.boundingBox();
    expect(after).not.toBeNull();
    expect(Math.abs(after!.y - before!.y)).toBeGreaterThan(20);
    await expect(page.locator(flightSelector)).toHaveCount(0);
    expect(await table.locator(seatSelector).evaluateAll(seats =>
      seats.every(seat => getComputedStyle(seat).visibility === 'visible'),
    )).toBe(true);
    await expect(table.locator('.playing-card-front')).toHaveCount(1);
    await expect(table.locator('.playing-card-back')).toHaveCount(2);
  });

  test('cancels flights and reveals destinations on viewport resize', async ({ page }) => {
    await openFixture(page);
    await page.getByTestId('deal').click();
    await expect(page.locator(flightSelector)).toHaveCount(3);
    await expect(page.getByTestId('table').locator(seatSelector).first()).toHaveCSS('visibility', 'hidden');
    await page.setViewportSize({ width: 600, height: 667 });
    await expect(page.locator(flightSelector)).toHaveCount(0);
    const table = page.getByTestId('table');
    expect(await table.locator(seatSelector).evaluateAll(seats =>
      seats.every(seat => getComputedStyle(seat).visibility === 'visible'),
    )).toBe(true);
    await expect(table.locator('.playing-card-front')).toHaveCount(1);
    await expect(table.locator('.playing-card-back')).toHaveCount(2);
  });

  test('cleans up privacy-safe flights when a seat is removed during a deal', async ({ page }) => {
    await openFixture(page);
    await page.getByTestId('deal').click();
    await expect(page.locator(flightSelector)).toHaveCount(3);

    const opponentFlights = page.locator(`${flightSelector}:nth-child(n+2)`);
    await expect(opponentFlights).toHaveCount(2);
    const opponentMarkup = await opponentFlights.evaluateAll((flights) =>
      flights.map((flight) => ({
        text: flight.textContent ?? '',
        html: flight.outerHTML.toLowerCase(),
      })),
    );
    for (const flight of opponentMarkup) {
      expect(flight.text).toBe('');
      expect(flight.html).not.toContain('king');
      expect(flight.html).not.toContain('hearts');
      expect(flight.html).not.toContain('opponent-');
    }

    await page.getByTestId('remove-seat').click();
    await expect(page.locator(flightSelector)).toHaveCount(0);
    await expect(page.getByTestId('table').locator('[data-deal-seat="opponent-1"]')).toHaveCount(0);
    await expect(page.getByTestId('table').locator(seatSelector)).toHaveCount(2);

    const remainingSeats = page.getByTestId('table').locator(seatSelector);
    const restored = await remainingSeats.evaluateAll((seats) =>
      seats.every((seat) => getComputedStyle(seat).visibility === 'visible'),
    );
    expect(restored).toBe(true);
    await expect(page.getByTestId('table').locator('.playing-card-front')).toHaveCount(1);
    await expect(page.getByTestId('table').locator('.playing-card-back')).toHaveCount(1);
  });

  test('resets privacy-safe flights when authoritative seats reorder during a deal', async ({ page }) => {
    await openFixture(page);
    await page.getByTestId('deal').click();
    await expect(page.locator(flightSelector)).toHaveCount(3);

    const opponentFlights = page.locator(`${flightSelector}:nth-child(n+2)`);
    await expect(opponentFlights).toHaveCount(2);
    const opponentMarkup = await opponentFlights.evaluateAll((flights) =>
      flights.map((flight) => ({
        text: flight.textContent ?? '',
        html: flight.outerHTML.toLowerCase(),
      })),
    );
    for (const flight of opponentMarkup) {
      expect(flight.text).toBe('');
      expect(flight.html).not.toContain('king');
      expect(flight.html).not.toContain('hearts');
      expect(flight.html).not.toContain('opponent-');
    }

    await page.getByTestId('reorder-seats').click();
    await expect(page.locator(flightSelector)).toHaveCount(0);

    const seats = page.getByTestId('table').locator(seatSelector);
    await expect(seats).toHaveCount(3);
    expect(await seats.evaluateAll((nodes) => nodes.map(node => node.getAttribute('data-deal-seat')))).toEqual([
      'opponent-2',
      'opponent-1',
      'hero',
    ]);
    expect(await seats.evaluateAll((nodes) =>
      nodes.every(node => getComputedStyle(node).visibility === 'visible'),
    )).toBe(true);
    await expect(page.getByTestId('table').locator('.playing-card-front')).toHaveCount(1);
    await expect(page.getByTestId('table').locator('.playing-card-back')).toHaveCount(2);
  });

  test('resets flights when an authoritative player joins between seats mid-deal', async ({ page }) => {
    await openFixture(page);
    const table = page.getByTestId('table');
    const shiftedSeat = table.locator('[data-deal-seat="opponent-1"]');
    const before = await shiftedSeat.boundingBox();
    expect(before).not.toBeNull();

    await page.getByTestId('deal').click();
    await expect(page.locator(flightSelector)).toHaveCount(3);
    await expect(shiftedSeat).toHaveCSS('visibility', 'hidden');
    const opponentFlights = page.locator(`${flightSelector}:nth-child(n+2)`);
    await expect(opponentFlights).toHaveCount(2);
    const opponentMarkup = await opponentFlights.evaluateAll(flights =>
      flights.map(flight => ({ html: flight.outerHTML.toLowerCase(), text: flight.textContent })),
    );
    for (const flight of opponentMarkup) {
      expect(flight.text).toBe('');
      expect(flight.html).not.toContain('king');
      expect(flight.html).not.toContain('hearts');
      expect(flight.html).not.toContain('opponent-');
    }

    await page.getByTestId('insert-seat').click();
    await expect(page.locator(flightSelector)).toHaveCount(0);
    const after = await shiftedSeat.boundingBox();
    expect(after).not.toBeNull();
    expect(after!.x).toBeGreaterThan(before!.x);
    const seats = table.locator(seatSelector);
    await expect(seats).toHaveCount(4);
    expect(await seats.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-deal-seat')))).toEqual([
      'hero', 'opponent-joined', 'opponent-1', 'opponent-2',
    ]);
    expect(await seats.evaluateAll(nodes =>
      nodes.every(node => getComputedStyle(node).visibility === 'visible'),
    )).toBe(true);
    await expect(table.locator('.playing-card-front')).toHaveCount(1);
    await expect(table.locator('.playing-card-back')).toHaveCount(3);
  });

  test('renders Badugi table effects and the authoritative turn timer', async ({ page }) => {
    await openFixture(page);
    const table = page.getByTestId('badugi-effects-table');
    await expect(table.getByTestId('badugi-turn-timer')).toBeVisible();
    await expect(table.locator('[data-five-seat-table="badugi-effects-test"]')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(table.locator('[data-player-seat="opponent-1"] > div')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.45)');
    await expect(table.locator('[data-player-seat="opponent-1"] > div')).toHaveCSS('backdrop-filter', 'blur(12px)');

    await page.getByTestId('effect-bet').click();
    await expect(page.locator('[data-badugi-chip-flight="bet"]')).toHaveCount(1);

    await page.waitForTimeout(900);
    await page.getByTestId('effect-payout').click();
    // Split payout: 2 winners × 3 chips each (multi-chip payout flights,
    // Detroit 2026-10-13; amount 50 < 500 → 3 chips per winner).
    await expect(page.locator('[data-badugi-chip-flight="payout"]')).toHaveCount(6);
  });

  test('moves folded Badugi cards toward the muck', async ({ page }) => {
    await openFixture(page);
    await page.getByTestId('effect-fold').click();
    await expect(page.locator('[data-badugi-fold-flight="opponent-1"]')).toBeVisible();
  });

  test('snaps to authoritative cards when an anchor is missing', async ({ page }) => {
    await openFixture(page);
    await page.getByTestId('missing-deck').click();
    await expect(page.locator(flightSelector)).toHaveCount(0);
    await expect(page.getByTestId('table').locator('.playing-card-front')).toHaveCount(1);
    await expect(page.getByTestId('table').locator('.playing-card-back')).toHaveCount(2);

    await page.reload();
    await openFixture(page);
    await page.getByTestId('missing-seat').click();
    await expect(page.locator(flightSelector)).toHaveCount(0);
    await expect(page.getByTestId('table').locator('.playing-card-front')).toHaveCount(1);
    await expect(page.getByTestId('table').locator('.playing-card-back')).toHaveCount(1);
  });

  test('snaps to authoritative cards in reduced-motion mode', async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 375, height: 667 },
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await openFixture(page);
    await page.getByTestId('deal').click();
    await expect(page.locator(flightSelector)).toHaveCount(0);
    await expect(page.getByTestId('table').locator('.playing-card-front')).toHaveCount(1);
    await expect(page.getByTestId('table').locator('.playing-card-back')).toHaveCount(2);
    await context.close();
  });

  test('completes a representative full-table deal within the timing cap', async ({ page }) => {
    await openFixture(page);
    await page.getByTestId('full-deal').click();
    await expect(page.locator(flightSelector)).toHaveCount(40);
    const started = Date.now();
    await expect(page.locator(flightSelector)).toHaveCount(0);
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThanOrEqual(fullTableTimingCapMs);
    await expect(page.getByTestId('table').locator('[data-deal-seat="hero"]')).toHaveCSS('visibility', 'visible');
  });
});