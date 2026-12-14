import { test, expect } from "@playwright/test";

async function open(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  return errors;
}

async function loadAllImages(page) {
  await page.evaluate(async () => {
    document.querySelectorAll("img[loading=lazy]").forEach((img) => (img.loading = "eager"));
    await Promise.all(
      [...document.images].map((img) =>
        img.complete ? null : new Promise((r) => img.addEventListener("load", r, { once: true }) || img.addEventListener("error", r, { once: true })),
      ),
    );
  });
}

test("content is in the HTML for search engines, without JavaScript", async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  await page.goto("/");
  await expect(page.locator("h1")).toContainText("Siti che portano");
  await expect(page.getByRole("heading", { name: "Studio", exact: true })).toBeVisible();
  // Reveal animations must not hide content when JS is off.
  await expect(page.locator(".case__lead").first()).toHaveCSS("opacity", "1");
  const ld = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
  expect(ld["@graph"][0]["@type"]).toBe("ProfessionalService");
  await ctx.close();
});

for (const width of [320, 390, 768, 1024, 1440]) {
  test(`layout at ${width}px: no horizontal scroll, images load, no errors`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const errors = await open(page);
    await loadAllImages(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const broken = await page.evaluate(() =>
      [...document.images].filter((i) => !i.naturalWidth).map((i) => i.currentSrc || i.src),
    );
    expect(broken).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test("navigation links reach every section", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  for (const id of ["lavori", "servizi", "metodo", "faq"]) {
    await page.locator(`.nav__links a[href="#${id}"]`).click();
    await expect(page.locator(`#${id}`)).toBeInViewport();
  }
  await page.locator(".nav__cta").click();
  await expect(page.locator("#contatti")).toBeInViewport();
});

test("mobile menu opens, navigates, closes with Escape", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const toggle = page.locator("[data-menu-toggle]");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.locator("#menu a[href='#servizi']").click();
  await expect(page.locator("#menu")).toBeHidden();
  await expect(page.locator("#servizi")).toBeInViewport();
  await toggle.click();
  await page.keyboard.press("Escape");
  await expect(page.locator("#menu")).toBeHidden();
  await expect(toggle).toBeFocused();
});

test("FAQ keeps one answer open at a time", async ({ page }) => {
  await open(page);
  const items = page.locator(".qa");
  await items.nth(0).locator("summary").click();
  await items.nth(1).locator("summary").click();
  await expect(items.nth(0)).not.toHaveAttribute("open", "");
  await expect(items.nth(1)).toHaveAttribute("open", "");
});

test("brief asks for a name, then prepares the WhatsApp message", async ({ page, context }) => {
  await open(page);
  await page.locator("#contatti").scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: /Invia su WhatsApp/ }).click();
  await expect(page.locator("[data-brief-error]")).toBeVisible();
  await expect(page.locator("#b-nome")).toBeFocused();

  await page.fill("#b-nome", "Marta, Pasticceria Rossi");
  await page.locator('input[name="tipo"][value="Sito web"]').check();
  await page.locator('input[name="budget"][value="1.000–3.000 €"]').check();
  await page.fill("#b-msg", "Vorrei ricevere ordini per le torte.");

  // Capture the URL instead of opening a real WhatsApp tab.
  await page.evaluate(() => {
    window.__opened = null;
    window.open = (url) => ((window.__opened = url), null);
  });
  await page.getByRole("button", { name: /Invia su WhatsApp/ }).click();
  const url = new URL(await page.evaluate(() => window.__opened));
  expect(url.origin + url.pathname).toBe("https://wa.me/393896322180");
  const text = url.searchParams.get("text");
  expect(text).toContain("sono Marta, Pasticceria Rossi");
  expect(text).toContain("Mi serve: Sito web");
  expect(text).toContain("Budget indicativo: 1.000–3.000 €");
  expect(text).toContain("ordini per le torte");
  await expect(page.locator("[data-brief-error]")).toBeHidden();
});

test("reduced motion shows everything immediately", async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.goto("/");
  await expect(page.locator(".svc").first()).toHaveCSS("opacity", "1");
  await ctx.close();
});

test("Forma demo is linked from the studies", async ({ page }) => {
  await open(page);
  await expect(page.locator('a.study[href="/demo/forma/"]')).toBeVisible();
});

test("CRAL poster is the first case, marked as client work, at 16:10", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page);
  const first = page.locator("#lavori .case").first();
  await expect(first.locator(".case__title")).toHaveText("Locandina convenzione CRAL");
  await expect(first.locator(".status")).toHaveText("Lavoro per un cliente");
  await expect(first.locator(".tags li", { hasText: "Concept" })).toHaveCount(0);
  await expect(page.locator("#lavori .case__num")).toHaveText(["01", "02", "03"]);
  const img = first.locator(".case__poster img");
  await expect(img).toHaveAttribute("loading", "lazy");
  await img.scrollIntoViewIfNeeded();
  await expect.poll(() => img.evaluate((i) => i.complete && i.naturalWidth > 0)).toBe(true);
  const box = await img.boundingBox();
  expect(Math.abs(box.width / box.height - 16 / 10)).toBeLessThan(0.02);
});

test("Groom concept reel waits off screen, then plays muted and looping", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page);
  const video = page.locator("video[data-autoplay]");
  await expect(video).toHaveAttribute("poster", "/video/groom-concept.jpg");
  expect(await video.evaluate((v) => v.paused)).toBe(true);
  await video.scrollIntoViewIfNeeded();
  await expect.poll(() => video.evaluate((v) => !v.paused && v.currentTime > 0)).toBe(true);
  expect(await video.evaluate((v) => [v.muted, v.loop, v.playsInline])).toEqual([true, true, true]);
  const box = await video.boundingBox();
  expect(Math.abs(box.width / box.height - 9 / 16)).toBeLessThan(0.02);
  // Scrolling past it pauses it again.
  await page.locator("#contatti").scrollIntoViewIfNeeded();
  await expect.poll(() => video.evaluate((v) => v.paused)).toBe(true);
});

test("services, brief options and footer links match the offer", async ({ page }) => {
  await open(page);
  await expect(page.locator(".svc h3")).toHaveText([
    "Siti web e landing page",
    "Gestionali e software su misura",
    "Video e contenuti social",
    "LinkedIn per aziende B2B",
    "Cura dopo il lancio",
  ]);
  const tipi = await page.locator('input[name="tipo"]').evaluateAll((els) => els.map((e) => e.value));
  expect(tipi).toEqual(["Sito web", "Landing page", "Gestionale su misura", "Video e contenuti", "LinkedIn per aziende", "Altro"]);
  const links = await page.locator(".footer__links a").evaluateAll((els) =>
    els.map((a) => [a.textContent.trim(), a.getAttribute("href"), a.target, a.rel]),
  );
  expect(links.slice(0, 4)).toEqual([
    ["Instagram", "https://www.instagram.com/kirillbielokon.studio/", "_blank", "noopener noreferrer"],
    ["LinkedIn", "https://www.linkedin.com/in/kirillbielokon/", "_blank", "noopener noreferrer"],
    ["Email", "mailto:kirillbielokon@gmail.com", "", ""],
    ["GitHub", "https://github.com/KirillBielokon", "_blank", "noopener noreferrer"],
  ]);
  for (const a of await page.locator('a[target="_blank"]').all()) {
    await expect(a).toHaveAttribute("rel", "noopener noreferrer");
  }
  await expect(page).toHaveTitle("Kirill Bielokon · Siti web, video e software su misura · Benevento");
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", "https://kirillbielokon.com/social-preview.png");
});
