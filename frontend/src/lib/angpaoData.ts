import type { AngpaoMethod, AngpaoRecord, AngpaoSide, AngpaoSummary } from "@/types/wedding";
import { normalizeGuestPhone } from "@/lib/guestData";

export interface AngpaoDraft {
  guestId: string | null;
  donorName: string;
  donorPhone: string;
  side: AngpaoSide;
  method: AngpaoMethod;
  amountInput: string;
  envelopeCode: string;
  giftDescription: string;
  isThanked: boolean;
  receivedDate: string; // YYYY-MM-DD
  notes: string;
}

export const ANGPAO_METHODS: Array<{ value: AngpaoMethod; label: string; shortLabel: string }> = [
  { value: "cash", label: "Tunai / Amplop Fisik", shortLabel: "Tunai / Amplop" },
  { value: "transfer", label: "Transfer Bank", shortLabel: "Transfer" },
  { value: "ewallet", label: "E-Wallet / QRIS", shortLabel: "QRIS / E-Wallet" },
  { value: "gift", label: "Kado Barang", shortLabel: "Kado Barang" },
];

export const ANGPAO_SIDES: Array<{ value: AngpaoSide; label: string }> = [
  { value: "bersama", label: "Bersama / Umum" },
  { value: "pria", label: "Pihak Mempelai Pria" },
  { value: "wanita", label: "Pihak Mempelai Wanita" },
];

export const QUICK_NOMINALS = [50_000, 100_000, 200_000, 500_000, 1_000_000];
const MAX_AMOUNT = 1_000_000_000_000;

const rupFormatter = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

export function formatRupiah(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  return rupFormatter.format(safe);
}

export function parseNominalInput(raw: string): number {
  const digitsOnly = raw.replace(/\D/g, "");
  if (!digitsOnly) return 0;
  const parsed = Number(digitsOnly);
  return Number.isSafeInteger(parsed) ? parsed : MAX_AMOUNT + 1;
}

export function formatNominalDigits(raw: string): string {
  const digitsOnly = raw.replace(/\D/g, "");
  if (!digitsOnly) return "";
  const parsed = Number(digitsOnly);
  if (!Number.isFinite(parsed)) return digitsOnly;
  return new Intl.NumberFormat("id-ID").format(parsed);
}

export function toLocalDateInputValue(isoOrDate?: string): string {
  const date = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(date.getTime())) return toLocalDateInputValue();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getAngpaoInputError(draft: AngpaoDraft): string | null {
  const name = draft.donorName.trim();
  if (!name) return "Nama pemberi angpao wajib diisi.";
  if (name.length > 150) return "Nama pemberi maksimal 150 karakter.";

  const phone = normalizeGuestPhone(draft.donorPhone);
  if (phone && !/^[1-9]\d{9,14}$/.test(phone)) {
    return "Nomor WhatsApp harus 10 sampai 15 digit dengan kode negara, misalnya 6281234567890.";
  }

  const amount = parseNominalInput(draft.amountInput);
  if (amount < 0 || amount > MAX_AMOUNT || !Number.isInteger(amount)) {
    return "Nominal tidak valid atau melebihi batas maksimum.";
  }

  if (draft.method !== "gift" && amount <= 0) {
    return "Nominal wajib lebih dari Rp0 untuk tunai, transfer, atau e-wallet.";
  }

  if (draft.method === "gift" && amount === 0 && !draft.giftDescription.trim()) {
    return "Isi deskripsi kado barang jika nominal tidak diisi.";
  }

  if (draft.envelopeCode.trim().length > 60) {
    return "Kode amplop atau rekening maksimal 60 karakter.";
  }

  if (draft.giftDescription.trim().length > 250) {
    return "Deskripsi kado maksimal 250 karakter.";
  }

  if (draft.notes.length > 1000) {
    return "Catatan maksimal 1.000 karakter.";
  }

  if (!draft.receivedDate || Number.isNaN(new Date(`${draft.receivedDate}T12:00:00`).getTime())) {
    return "Tanggal diterima tidak valid.";
  }

  return null;
}

export function computeAngpaoSummary(records: AngpaoRecord[]): AngpaoSummary {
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
    const amount = Number.isFinite(r.amount) ? Math.max(0, Math.round(r.amount)) : 0;
    totalAmount += amount;
    if (r.isThanked) thankedCount += 1;

    if (r.method === "cash") {
      cashAmount += amount;
      cashCount += 1;
    } else if (r.method === "transfer") {
      transferAmount += amount;
      transferCount += 1;
    } else if (r.method === "ewallet") {
      ewalletAmount += amount;
      ewalletCount += 1;
    } else if (r.method === "gift") {
      giftCount += 1;
    }

    if (r.side === "pria") priaAmount += amount;
    else if (r.side === "wanita") wanitaAmount += amount;
    else bersamaAmount += amount;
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

export function getAngpaoMethodLabel(method: AngpaoMethod): string {
  return ANGPAO_METHODS.find((m) => m.value === method)?.shortLabel || method;
}

export function getAngpaoSideLabel(side: AngpaoSide): string {
  return ANGPAO_SIDES.find((s) => s.value === side)?.label || side;
}

export function buildAngpaoThankYouWhatsAppUrl(params: {
  phone: string;
  donorName: string;
  groomName: string;
  brideName: string;
  method: AngpaoMethod;
}): string {
  const cleanPhone = normalizeGuestPhone(params.phone);
  const giftPhrase = params.method === "gift" ? "kado dan perhatiannya" : "tanda kasih dan doa restunya";
  const coupleLabel = [params.groomName.trim(), params.brideName.trim()].filter(Boolean).join(" & ") || "kami";

  const message =
    `Halo ${params.donorName.trim()}, terima kasih banyak atas kehadiran serta ${giftPhrase} di pernikahan ${coupleLabel}. ` +
    `Semoga kebaikan dan doa yang diberikan dibalas dengan keberkahan berlimpah. Salam hangat dari kami.`;

  const encoded = encodeURIComponent(message);
  return cleanPhone ? `https://wa.me/${cleanPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? "");
  // Prefix formula-like cells so spreadsheet tools treat them strictly as text.
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function buildAngpaoCsv(records: AngpaoRecord[]): string {
  const headers = [
    "Tanggal Diterima",
    "Nama Pemberi",
    "WhatsApp",
    "Pihak",
    "Metode",
    "Kode Amplop / Rekening",
    "Nominal (IDR)",
    "Deskripsi Kado",
    "Status Terima Kasih",
    "Catatan",
  ];

  const rows = records.map((r) => [
    toLocalDateInputValue(r.receivedAt),
    r.donorName,
    r.donorPhone || "",
    getAngpaoSideLabel(r.side),
    getAngpaoMethodLabel(r.method),
    r.envelopeCode || "",
    r.amount,
    r.giftDescription || "",
    r.isThanked ? "Sudah" : "Belum",
    r.notes || "",
  ]);

  const lines = [headers, ...rows].map((row) => row.map(escapeCsvCell).join(","));
  return `\uFEFF${lines.join("\r\n")}`;
}
