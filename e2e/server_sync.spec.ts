import { expect, test, type Page } from "@playwright/test";
import type { Appointment } from "../src/model.js";
import { at, offline, openCalendar, timed, TUESDAY, WEEK } from "./seed.js";
test.beforeEach(async ({ page }) => { await at(page, "09:30"); });
test("the built server exposes seeded records through its production API", async ({ page }) => {
  const appointment = timed(WEEK[3], "10:00", "11:00", "Servertermin");
  await openCalendar(page, { appointments: [appointment] });
  const snapshot = await page.evaluate(async () => { const response = await fetch("/api/records"); if (!response.ok) throw new Error("records endpoint failed"); return response.json(); });
  expect(snapshot.records).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: "appointments", id: appointment.id, record: expect.objectContaining({ title: "Servertermin" }) }),
  ]));
});
test("field patches merge independent changes and publish them over SSE", async ({ page }) => {
  await offline(page);
  await page.goto("/kalender/");
  const appointment = timed(TUESDAY, "10:00", "11:00", "Ausgangstermin");
  await seedRecord(page, appointment);
  const result = await page.evaluate(async id => {
    const source = new EventSource("/api/events");
    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("SSE connection timed out")), 5000);
        source.onopen = () => { clearTimeout(timeout); resolve(); };
        source.onerror = () => { clearTimeout(timeout); reject(new Error("SSE connection failed")); };
      });
      const event = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("SSE change event timed out")), 5000);
        source.onmessage = message => {
          const change = JSON.parse(message.data);
          if (change.id === id) { clearTimeout(timeout); resolve(change); }
        };
      });
      const response = await fetch(`/api/records/appointments/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ patch: { set: { title: "Geändert", speech: "Bitte losgehen" } } }),
      });
      if (!response.ok) throw new Error(`PATCH failed: ${response.status} ${await response.text()}`);
      return { change: await event, record: await (await fetch(`/api/records/appointments/${id}`)).json() };
    } finally { source.close(); }
  }, appointment.id);
  expect(result.change).toMatchObject({ kind: "appointments", id: appointment.id, deleted: false });
  expect(result.record.record).toMatchObject({ title: "Geändert", speech: "Bitte losgehen" });
});
async function seedRecord(page: Page, record: Appointment): Promise<void> {
  const result = await page.evaluate(async record => { const response = await fetch("/api/__test/reset", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ appointments: [record] }) }); return { ok: response.ok, status: response.status, text: await response.text() }; }, record);
  if (!result.ok) throw new Error(`E2E reset failed: ${result.status} ${result.text}`);
}
test("server-owned calendar data survives a fresh page load", async ({ page }) => {
  const appointment = timed(WEEK[3], "10:00", "11:00", "Serverwoche");
  await openCalendar(page, { appointments: [appointment] });
  await expect(page.getByRole("main").getByRole("button", { name: "Serverwoche", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("main").getByRole("button", { name: "Serverwoche", exact: true })).toBeVisible();
});
