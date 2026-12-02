import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

const helperPath = new URL("./angpaoData.ts", import.meta.url);
const source = await readFile(helperPath, "utf8");
const runtimeSource = stripTypeScriptTypes(source).replace(
  /(["'])@\/lib\/guestData\1/g,
  JSON.stringify(new URL("./guestData.ts", import.meta.url).href)
);
const helpers = await import(`data:text/javascript;base64,${Buffer.from(runtimeSource).toString("base64")}`);

test("formatRupiah formats Indonesian currency without decimals", () => {
  assert.equal(helpers.formatRupiah(150000), "Rp\u00a0150.000");
  assert.equal(helpers.formatRupiah(0), "Rp\u00a00");
});

test("getAngpaoInputError validates required fields, nominal rules, and gift description", () => {
  const baseDraft = {
    guestId: null,
    donorName: "Bpk. Agus",
    donorPhone: "0812-3456-7890",
    side: "pria",
    method: "cash",
    amountInput: "200.000",
    envelopeCode: "Amplop #01",
    giftDescription: "",
    isThanked: false,
    receivedDate: "2026-11-28",
    notes: "",
  };

  assert.equal(helpers.getAngpaoInputError(baseDraft), null);
  assert.ok(helpers.getAngpaoInputError({ ...baseDraft, donorName: "  " }));
  assert.ok(helpers.getAngpaoInputError({ ...baseDraft, amountInput: "0" }));
  assert.ok(helpers.getAngpaoInputError({ ...baseDraft, donorPhone: "abc" }));
  assert.ok(helpers.getAngpaoInputError({ ...baseDraft, method: "gift", amountInput: "0", giftDescription: "" }));
  assert.equal(
    helpers.getAngpaoInputError({ ...baseDraft, method: "gift", amountInput: "0", giftDescription: "Rice cooker" }),
    null
  );
});

test("computeAngpaoSummary aggregates amounts and counts across methods and sides", () => {
  const summary = helpers.computeAngpaoSummary([
    {
      id: "1",
      guestId: null,
      donorName: "A",
      donorPhone: "",
      side: "pria",
      method: "cash",
      amount: 100000,
      envelopeCode: "",
      giftDescription: "",
      isThanked: true,
      thankedAt: "2026-11-28T10:00:00.000Z",
      receivedAt: "2026-11-28T10:00:00.000Z",
      notes: "",
      createdAt: "2026-11-28T10:00:00.000Z",
      updatedAt: "2026-11-28T10:00:00.000Z",
    },
    {
      id: "2",
      guestId: null,
      donorName: "B",
      donorPhone: "",
      side: "wanita",
      method: "transfer",
      amount: 250000,
      envelopeCode: "BCA",
      giftDescription: "",
      isThanked: false,
      thankedAt: null,
      receivedAt: "2026-11-28T10:00:00.000Z",
      notes: "",
      createdAt: "2026-11-28T10:00:00.000Z",
      updatedAt: "2026-11-28T10:00:00.000Z",
    },
    {
      id: "3",
      guestId: null,
      donorName: "C",
      donorPhone: "",
      side: "bersama",
      method: "gift",
      amount: 0,
      envelopeCode: "",
      giftDescription: "Bedcover",
      isThanked: false,
      thankedAt: null,
      receivedAt: "2026-11-28T10:00:00.000Z",
      notes: "",
      createdAt: "2026-11-28T10:00:00.000Z",
      updatedAt: "2026-11-28T10:00:00.000Z",
    },
  ]);

  assert.equal(summary.totalAmount, 350000);
  assert.equal(summary.totalCount, 3);
  assert.equal(summary.thankedCount, 1);
  assert.equal(summary.unthankedCount, 2);
  assert.equal(summary.cashAmount, 100000);
  assert.equal(summary.transferAmount, 250000);
  assert.equal(summary.giftCount, 1);
  assert.equal(summary.priaAmount, 100000);
  assert.equal(summary.wanitaAmount, 250000);
});

test("buildAngpaoCsv neutralizes formula injection and includes BOM", () => {
  const csv = helpers.buildAngpaoCsv([
    {
      id: "1",
      guestId: null,
      donorName: "=CMD('calc')",
      donorPhone: "6281234567890",
      side: "bersama",
      method: "cash",
      amount: 100000,
      envelopeCode: "+A1",
      giftDescription: "",
      isThanked: false,
      thankedAt: null,
      receivedAt: "2026-11-28T10:00:00.000Z",
      notes: "Baris 1\nBaris 2",
      createdAt: "2026-11-28T10:00:00.000Z",
      updatedAt: "2026-11-28T10:00:00.000Z",
    },
  ]);

  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes("'=CMD('calc')"));
  assert.ok(csv.includes("'+A1"));
  assert.ok(csv.includes('"Baris 1\nBaris 2"'));
});

test("buildAngpaoThankYouWhatsAppUrl encodes phone and message without em dash", () => {
  const url = helpers.buildAngpaoThankYouWhatsAppUrl({
    phone: "0812-3456-7890",
    donorName: "Rina",
    groomName: "Gilang",
    brideName: "Salsadila",
    method: "transfer",
  });
  assert.ok(url.startsWith("https://wa.me/6281234567890?text="));
  const decoded = decodeURIComponent(url.split("?text=")[1]);
  assert.ok(decoded.includes("Rina"));
  assert.ok(decoded.includes("Gilang & Salsadila"));
  assert.equal(decoded.includes("\u2014"), false);
});
