import { GuestValidationError, normalizeGuestPhone } from "./guestValidation";

export type AngpaoMethod = "cash" | "transfer" | "ewallet" | "gift";
export type AngpaoSide = "pria" | "wanita" | "bersama";

export interface AngpaoInput {
  guestId: string | null;
  donorName: string;
  donorPhone: string;
  side: AngpaoSide;
  method: AngpaoMethod;
  amount: number;
  envelopeCode: string;
  giftDescription: string;
  isThanked: boolean;
  receivedAt: string;
  notes: string;
}

export type AngpaoUpdates = Partial<AngpaoInput>;

export interface FormattedAngpaoRecord extends AngpaoInput {
  id: string;
  thankedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const VALID_METHODS = new Set<AngpaoMethod>(["cash", "transfer", "ewallet", "gift"]);
const VALID_SIDES = new Set<AngpaoSide>(["pria", "wanita", "bersama"]);
const MAX_AMOUNT = 1_000_000_000_000;

export class AngpaoValidationError extends Error {}

function readBody(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new AngpaoValidationError("Data angpao harus berupa objek");
  }
  return input as Record<string, unknown>;
}

function readText(value: unknown, label: string, required: boolean, maxLength: number): string {
  if (typeof value !== "string") {
    throw new AngpaoValidationError(`${label} harus berupa teks`);
  }
  const text = value.trim();
  if (required && !text) {
    throw new AngpaoValidationError(`${label} wajib diisi`);
  }
  if (text.length > maxLength) {
    throw new AngpaoValidationError(`${label} maksimal ${maxLength} karakter`);
  }
  return text;
}

function readOptionalGuestId(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new AngpaoValidationError("ID tamu harus berupa teks");
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > 100) {
    throw new AngpaoValidationError("ID tamu maksimal 100 karakter");
  }
  return trimmed;
}

function readMethod(value: unknown): AngpaoMethod {
  if (typeof value !== "string" || !VALID_METHODS.has(value as AngpaoMethod)) {
    throw new AngpaoValidationError("Metode angpao tidak valid (pilih cash, transfer, ewallet, atau gift)");
  }
  return value as AngpaoMethod;
}

function readSide(value: unknown): AngpaoSide {
  if (typeof value !== "string" || !VALID_SIDES.has(value as AngpaoSide)) {
    throw new AngpaoValidationError("Pihak mempelai tidak valid (pilih pria, wanita, atau bersama)");
  }
  return value as AngpaoSide;
}

function readAmount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value) || value < 0 || value > MAX_AMOUNT) {
    throw new AngpaoValidationError("Nominal harus berupa bilangan bulat non-negatif yang valid");
  }
  return value;
}

function readReceivedAt(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new AngpaoValidationError("Tanggal diterima wajib diisi");
  }
  const parsed = new Date(value.trim());
  if (Number.isNaN(parsed.getTime())) {
    throw new AngpaoValidationError("Format tanggal diterima tidak valid");
  }
  return parsed.toISOString();
}

function normalizePhoneField(value: unknown): string {
  try {
    return normalizeGuestPhone(value === undefined || value === null ? "" : value);
  } catch (err) {
    if (err instanceof GuestValidationError) {
      throw new AngpaoValidationError(err.message);
    }
    throw err;
  }
}

export function validateAngpaoCreate(input: unknown): AngpaoInput {
  const body = readBody(input);
  const method = body.method === undefined ? "cash" : readMethod(body.method);
  const amount = body.amount === undefined ? 0 : readAmount(body.amount);
  const giftDescription = readText(
    body.giftDescription === undefined ? "" : body.giftDescription,
    "Deskripsi kado",
    false,
    250
  );

  if (method !== "gift" && amount <= 0) {
    throw new AngpaoValidationError("Nominal angpao harus lebih dari Rp0 untuk metode tunai, transfer, atau e-wallet");
  }
  if (method === "gift" && amount === 0 && !giftDescription) {
    throw new AngpaoValidationError("Deskripsi kado wajib diisi jika nominal kado Rp0");
  }

  let isThanked = false;
  if (body.isThanked !== undefined) {
    if (typeof body.isThanked !== "boolean") {
      throw new AngpaoValidationError("Status ucapan terima kasih harus berupa boolean");
    }
    isThanked = body.isThanked;
  }

  return {
    guestId: readOptionalGuestId(body.guestId),
    donorName: readText(body.donorName, "Nama pemberi", true, 150),
    donorPhone: normalizePhoneField(body.donorPhone),
    side: body.side === undefined ? "bersama" : readSide(body.side),
    method,
    amount,
    envelopeCode: readText(body.envelopeCode === undefined ? "" : body.envelopeCode, "Kode amplop/rekening", false, 60),
    giftDescription,
    isThanked,
    receivedAt: body.receivedAt === undefined ? new Date().toISOString() : readReceivedAt(body.receivedAt),
    notes: readText(body.notes === undefined ? "" : body.notes, "Catatan", false, 1000),
  };
}

export function validateAngpaoUpdate(input: unknown): AngpaoUpdates {
  const body = readBody(input);
  const updates: AngpaoUpdates = {};

  if (Object.hasOwn(body, "guestId")) updates.guestId = readOptionalGuestId(body.guestId);
  if (Object.hasOwn(body, "donorName")) updates.donorName = readText(body.donorName, "Nama pemberi", true, 150);
  if (Object.hasOwn(body, "donorPhone")) updates.donorPhone = normalizePhoneField(body.donorPhone);
  if (Object.hasOwn(body, "side")) updates.side = readSide(body.side);
  if (Object.hasOwn(body, "method")) updates.method = readMethod(body.method);
  if (Object.hasOwn(body, "amount")) updates.amount = readAmount(body.amount);
  if (Object.hasOwn(body, "envelopeCode")) {
    updates.envelopeCode = readText(body.envelopeCode, "Kode amplop/rekening", false, 60);
  }
  if (Object.hasOwn(body, "giftDescription")) {
    updates.giftDescription = readText(body.giftDescription, "Deskripsi kado", false, 250);
  }
  if (Object.hasOwn(body, "isThanked")) {
    if (typeof body.isThanked !== "boolean") {
      throw new AngpaoValidationError("Status ucapan terima kasih harus berupa boolean");
    }
    updates.isThanked = body.isThanked;
  }
  if (Object.hasOwn(body, "receivedAt")) updates.receivedAt = readReceivedAt(body.receivedAt);
  if (Object.hasOwn(body, "notes")) updates.notes = readText(body.notes, "Catatan", false, 1000);

  if (Object.keys(updates).length === 0) {
    throw new AngpaoValidationError("Tidak ada perubahan data angpao");
  }

  return updates;
}

export function ensureMergedAngpaoValid(merged: {
  method: AngpaoMethod;
  amount: number;
  giftDescription: string;
}): void {
  if (merged.method !== "gift" && merged.amount <= 0) {
    throw new AngpaoValidationError("Nominal angpao harus lebih dari Rp0 untuk metode tunai, transfer, atau e-wallet");
  }
  if (merged.method === "gift" && merged.amount === 0 && !merged.giftDescription.trim()) {
    throw new AngpaoValidationError("Deskripsi kado wajib diisi jika nominal kado Rp0");
  }
}

export function formatAngpaoRecord(row: Record<string, any>): FormattedAngpaoRecord {
  const rawMethod = row.method;
  const method: AngpaoMethod = VALID_METHODS.has(rawMethod) ? rawMethod : "cash";
  const rawSide = row.side;
  const side: AngpaoSide = VALID_SIDES.has(rawSide) ? rawSide : "bersama";
  const amountValue = Number(row.amount ?? 0);

  return {
    id: String(row.id),
    guestId: row.guestId ?? row.guest_id ?? null,
    donorName: String(row.donorName ?? row.donor_name ?? ""),
    donorPhone: String(row.donorPhone ?? row.donor_phone ?? ""),
    side,
    method,
    amount: Number.isFinite(amountValue) ? Math.max(0, Math.round(amountValue)) : 0,
    envelopeCode: String(row.envelopeCode ?? row.envelope_code ?? ""),
    giftDescription: String(row.giftDescription ?? row.gift_description ?? ""),
    isThanked: Boolean(row.isThanked ?? row.is_thanked),
    thankedAt: row.thankedAt ?? row.thanked_at ?? null,
    receivedAt: row.receivedAt ?? row.received_at ?? row.createdAt ?? row.created_at ?? new Date().toISOString(),
    notes: String(row.notes ?? ""),
    createdAt: row.createdAt ?? row.created_at ?? new Date().toISOString(),
    updatedAt: row.updatedAt ?? row.updated_at ?? new Date().toISOString(),
  };
}

export function computeAngpaoSummary(records: FormattedAngpaoRecord[]) {
  let totalAmount = 0;
  let thankedCount = 0;
  let cashAmount = 0;
  let cashCount = 0;
  let transferAmount = 0;
  let transferCount = 0;
  let ewalletAmount = 0;
  let ewalletCount = 0;
  let giftCount = 0;
  let priaAmount = 0;
  let wanitaAmount = 0;
  let bersamaAmount = 0;

  for (const r of records) {
    totalAmount += r.amount;
    if (r.isThanked) thankedCount += 1;

    if (r.method === "cash") {
      cashAmount += r.amount;
      cashCount += 1;
    } else if (r.method === "transfer") {
      transferAmount += r.amount;
      transferCount += 1;
    } else if (r.method === "ewallet") {
      ewalletAmount += r.amount;
      ewalletCount += 1;
    } else if (r.method === "gift") {
      giftCount += 1;
    }

    if (r.side === "pria") priaAmount += r.amount;
    else if (r.side === "wanita") wanitaAmount += r.amount;
    else bersamaAmount += r.amount;
  }

  return {
    totalAmount,
    totalCount: records.length,
    thankedCount,
    unthankedCount: records.length - thankedCount,
    cashAmount,
    cashCount,
    transferAmount,
    transferCount,
    ewalletAmount,
    ewalletCount,
    giftCount,
    priaAmount,
    wanitaAmount,
    bersamaAmount,
  };
}
