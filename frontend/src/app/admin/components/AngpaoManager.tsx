"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import type {
  AngpaoMethod,
  AngpaoRecord,
  AngpaoSide,
  GuestItem,
  WeddingInvitationData,
} from "@/types/wedding";
import {
  ANGPAO_METHODS,
  ANGPAO_SIDES,
  QUICK_NOMINALS,
  buildAngpaoCsv,
  buildAngpaoThankYouWhatsAppUrl,
  computeAngpaoSummary,
  formatNominalDigits,
  formatRupiah,
  getAngpaoInputError,
  getAngpaoMethodLabel,
  getAngpaoSideLabel,
  toLocalDateInputValue,
  type AngpaoDraft,
} from "@/lib/angpaoData";
import {
  createAngpaoToBackend,
  deleteAngpaoFromBackend,
  fetchAngpaoFromBackend,
  updateAngpaoInBackend,
} from "@/lib/api";
import {
  AlertCircle,
  Banknote,
  Building2,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Gift,
  HeartHandshake,
  Loader2,
  MessageCircle,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Smartphone,
  Trash2,
  Wallet,
  X,
} from "lucide-react";

interface AngpaoManagerProps {
  data: WeddingInvitationData;
  guests: GuestItem[];
  records: AngpaoRecord[];
  loading: boolean;
  loadError: string;
  onRecordsChange: (records: AngpaoRecord[]) => void;
  onReload: () => Promise<void>;
}

const PAGE_SIZE = 25;
const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900";

const createEmptyDraft = (overrides?: Partial<AngpaoDraft>): AngpaoDraft => ({
  guestId: null,
  donorName: "",
  donorPhone: "",
  side: "bersama",
  method: "cash",
  amountInput: "",
  envelopeCode: "",
  giftDescription: "",
  isThanked: false,
  receivedDate: toLocalDateInputValue(),
  notes: "",
  ...overrides,
});

function MethodIcon({ method, className }: { method: AngpaoMethod; className?: string }) {
  if (method === "transfer") return <Building2 className={className} />;
  if (method === "ewallet") return <Smartphone className={className} />;
  if (method === "gift") return <Gift className={className} />;
  return <Banknote className={className} />;
}

function getMethodBadgeClass(method: AngpaoMethod): string {
  if (method === "transfer") return "bg-slate-100 text-slate-800 border-slate-300";
  if (method === "ewallet") return "bg-amber-50 text-amber-900 border-amber-300";
  if (method === "gift") return "bg-rose-50 text-rose-900 border-rose-200";
  return "bg-emerald-50 text-emerald-900 border-emerald-200";
}

export function AngpaoManager({
  data,
  guests,
  records,
  loading,
  loadError,
  onRecordsChange,
  onReload,
}: AngpaoManagerProps) {
  const [search, setSearch] = useState("");
  const [methodFilter, setMethodFilter] = useState<"all" | AngpaoMethod>("all");
  const [sideFilter, setSideFilter] = useState<"all" | AngpaoSide>("all");
  const [thankedFilter, setThankedFilter] = useState<"all" | "thanked" | "pending">("all");
  const [page, setPage] = useState(0);

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<AngpaoDraft>(() => createEmptyDraft());
  const [keepAdding, setKeepAdding] = useState(false);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");

  const mutationInFlight = useRef(false);
  const donorInputRef = useRef<HTMLInputElement>(null);
  const formId = useId();

  const summary = useMemo(() => computeAngpaoSummary(records), [records]);

  const groomName = data.couple?.groom?.name?.trim() || "Mempelai Pria";
  const brideName = data.couple?.bride?.name?.trim() || "Mempelai Wanita";

  const closeForm = useCallback(() => {
    setFormOpen(false);
    setEditingId(null);
    setDraft(createEmptyDraft());
    setFormError("");
  }, []);

  useEffect(() => {
    if (formOpen) {
      donorInputRef.current?.focus();
    }
  }, [formOpen, editingId]);

  useEffect(() => {
    if (!formOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !mutationInFlight.current) {
        closeForm();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [formOpen, closeForm]);

  const openCreateForm = () => {
    setEditingId(null);
    setDraft(createEmptyDraft());
    setFormError("");
    setNotice("");
    setFormOpen(true);
  };

  const openEditForm = (record: AngpaoRecord) => {
    setEditingId(record.id);
    setDraft({
      guestId: record.guestId,
      donorName: record.donorName,
      donorPhone: record.donorPhone,
      side: record.side,
      method: record.method,
      amountInput: record.amount > 0 ? formatNominalDigits(String(record.amount)) : "",
      envelopeCode: record.envelopeCode,
      giftDescription: record.giftDescription,
      isThanked: record.isThanked,
      receivedDate: toLocalDateInputValue(record.receivedAt),
      notes: record.notes,
    });
    setFormError("");
    setNotice("");
    setFormOpen(true);
  };

  const handleSelectGuest = (guestId: string) => {
    if (!guestId) {
      setDraft((prev) => ({ ...prev, guestId: null }));
      return;
    }
    const matched = guests.find((g) => g.id === guestId);
    if (!matched) return;
    setDraft((prev) => ({
      ...prev,
      guestId: matched.id,
      donorName: matched.name,
      donorPhone: matched.phone || prev.donorPhone,
    }));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (mutationInFlight.current) return;

    const validationError = getAngpaoInputError(draft);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    mutationInFlight.current = true;
    setBusyKey("save");
    setFormError("");
    setNotice("");

    try {
      if (editingId) {
        const updated = await updateAngpaoInBackend(editingId, draft);
        onRecordsChange(records.map((r) => (r.id === updated.id ? updated : r)));
        setNotice(`Catatan angpao dari ${updated.donorName} berhasil diperbarui.`);
        closeForm();
      } else {
        const created = await createAngpaoToBackend(draft);
        onRecordsChange([created, ...records]);
        setPage(0);
        setNotice(
          `Catatan angpao dari ${created.donorName} (${
            created.amount > 0 ? formatRupiah(created.amount) : created.giftDescription
          }) berhasil disimpan.`
        );
        if (keepAdding) {
          // Keep method, side, and date so consecutive envelope entries stay fast.
          setDraft(
            createEmptyDraft({
              method: draft.method,
              side: draft.side,
              receivedDate: draft.receivedDate,
            })
          );
          setTimeout(() => donorInputRef.current?.focus(), 0);
        } else {
          closeForm();
        }
      }
    } catch (err) {
      // Refresh from server in case the write succeeded before the response arrived.
      try {
        const fresh = await fetchAngpaoFromBackend();
        onRecordsChange(fresh.records);
      } catch {
        // Keep existing records and draft intact if server is unreachable.
      }
      setFormError(
        err instanceof Error ? err.message : "Gagal menyimpan catatan angpao. Periksa koneksi server."
      );
    } finally {
      mutationInFlight.current = false;
      setBusyKey(null);
      setKeepAdding(false);
    }
  };

  const handleToggleThanked = async (record: AngpaoRecord) => {
    if (mutationInFlight.current) return;
    mutationInFlight.current = true;
    setBusyKey(`thank_${record.id}`);
    setFormError("");
    setNotice("");
    try {
      const updated = await updateAngpaoInBackend(record.id, { isThanked: !record.isThanked });
      onRecordsChange(records.map((r) => (r.id === updated.id ? updated : r)));
      setNotice(
        updated.isThanked
          ? `Ucapan terima kasih untuk ${updated.donorName} ditandai sudah dikirim.`
          : `Status ucapan terima kasih untuk ${updated.donorName} dikembalikan ke belum.`
      );
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Gagal memperbarui status ucapan terima kasih."
      );
    } finally {
      mutationInFlight.current = false;
      setBusyKey(null);
    }
  };

  const handleDelete = async (record: AngpaoRecord) => {
    if (mutationInFlight.current) return;
    const nominalLabel = record.amount > 0 ? ` (${formatRupiah(record.amount)})` : "";
    if (!window.confirm(`Hapus catatan angpao dari ${record.donorName}${nominalLabel}?`)) {
      return;
    }
    mutationInFlight.current = true;
    setBusyKey(`delete_${record.id}`);
    setFormError("");
    setNotice("");
    try {
      await deleteAngpaoFromBackend(record.id);
      onRecordsChange(records.filter((r) => r.id !== record.id));
      if (editingId === record.id) closeForm();
      setNotice(`Catatan angpao dari ${record.donorName} berhasil dihapus.`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Gagal menghapus catatan angpao.");
    } finally {
      mutationInFlight.current = false;
      setBusyKey(null);
    }
  };

  const handleSendWhatsAppThankYou = (record: AngpaoRecord) => {
    if (!record.donorPhone) return;
    const url = buildAngpaoThankYouWhatsAppUrl({
      phone: record.donorPhone,
      donorName: record.donorName,
      groomName,
      brideName,
      method: record.method,
    });
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const query = search.trim().toLocaleLowerCase("id-ID");
  const filteredRecords = useMemo(() => {
    const normalizedQuery = search.trim().toLocaleLowerCase("id-ID");
    return records.filter((r) => {
      const matchesSearch =
        !normalizedQuery ||
        [r.donorName, r.donorPhone, r.envelopeCode, r.giftDescription, r.notes].some((val) =>
          val.toLocaleLowerCase("id-ID").includes(normalizedQuery)
        );
      const matchesMethod = methodFilter === "all" || r.method === methodFilter;
      const matchesSide = sideFilter === "all" || r.side === sideFilter;
      const matchesThanked =
        thankedFilter === "all" ||
        (thankedFilter === "thanked" ? r.isThanked : !r.isThanked);
      return matchesSearch && matchesMethod && matchesSide && matchesThanked;
    });
  }, [records, search, methodFilter, sideFilter, thankedFilter]);

  const filteredTotalAmount = useMemo(
    () => filteredRecords.reduce((sum, item) => sum + item.amount, 0),
    [filteredRecords]
  );

  const hasActiveFilter =
    Boolean(query) || methodFilter !== "all" || sideFilter !== "all" || thankedFilter !== "all";

  const resetFilters = () => {
    setSearch("");
    setMethodFilter("all");
    setSideFilter("all");
    setThankedFilter("all");
    setPage(0);
  };

  const pageCount = Math.max(1, Math.ceil(filteredRecords.length / PAGE_SIZE));
  const activePage = Math.min(page, pageCount - 1);
  const visibleRecords = useMemo(() => {
    return filteredRecords.slice(activePage * PAGE_SIZE, (activePage + 1) * PAGE_SIZE);
  }, [filteredRecords, activePage]);

  const handleExportCsv = () => {
    if (records.length === 0) return;
    const csv = buildAngpaoCsv(filteredRecords.length > 0 ? filteredRecords : records);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `catatan-angpao-${toLocalDateInputValue()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const thankedPercent =
    summary.totalCount > 0 ? Math.round((summary.thankedCount / summary.totalCount) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-7 shadow-[0_2px_12px_rgba(0,0,0,0.03)] flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-[11px] font-mono font-semibold text-slate-600 uppercase tracking-wider">
            <Wallet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Pembukuan Tanda Kasih</span>
          </div>
          <h2 className="text-xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            Catatan Angpao &amp; Kado
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
            Catat amplop tunai, transfer bank, QRIS atau e-wallet, dan kado barang dari tamu beserta status ucapan terima kasih.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={openCreateForm}
            className={`min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer ${focusRing}`}
          >
            <Plus className="w-4 h-4 text-amber-300" />
            <span>Catat Angpao</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={records.length === 0}
            className={`min-h-[44px] px-4 py-2.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${focusRing}`}
          >
            <Download className="w-4 h-4 text-slate-600" />
            <span>Ekspor CSV</span>
          </button>

          <button
            type="button"
            onClick={() => onReload()}
            disabled={loading}
            className={`min-h-[44px] min-w-[44px] px-3 py-2.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${focusRing}`}
            title="Muat ulang data dari server"
            aria-label="Muat ulang catatan angpao"
          >
            <RotateCcw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">Muat Ulang</span>
          </button>
        </div>
      </div>

      {/* Ringkasan Nominal & Sebaran */}
      <section aria-label="Ringkasan Angpao" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-[0_2px_8px_rgba(0,0,0,0.02)] flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[11px] font-mono uppercase tracking-wider text-slate-600 font-semibold">
                Total Nominal Tercatat
              </span>
              <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <Wallet className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl sm:text-[26px] font-bold text-emerald-800 font-mono tabular-nums tracking-tight break-all">
              {formatRupiah(summary.totalAmount)}
            </div>
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-100 text-[11px] text-slate-600 flex items-center justify-between gap-2">
            <span>{summary.totalCount} catatan masuk</span>
            {summary.giftCount > 0 && (
              <span className="font-mono font-medium text-slate-700">{summary.giftCount} kado barang</span>
            )}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-[0_2px_8px_rgba(0,0,0,0.02)] flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[11px] font-mono uppercase tracking-wider text-slate-600 font-semibold">
                Tunai / Amplop Fisik
              </span>
              <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                <Banknote className="w-4 h-4" />
              </div>
            </div>
            <div className="text-xl sm:text-2xl font-bold text-slate-900 font-mono tabular-nums tracking-tight break-all">
              {formatRupiah(summary.cashAmount)}
            </div>
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-100 text-[11px] text-slate-600">
            {summary.cashCount} amplop tunai tercatat
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-[0_2px_8px_rgba(0,0,0,0.02)] flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[11px] font-mono uppercase tracking-wider text-slate-600 font-semibold">
                Transfer &amp; QRIS
              </span>
              <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-800 flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4" />
              </div>
            </div>
            <div className="text-xl sm:text-2xl font-bold text-slate-900 font-mono tabular-nums tracking-tight break-all">
              {formatRupiah(summary.transferAmount + summary.ewalletAmount)}
            </div>
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-100 text-[11px] text-slate-600">
            {summary.transferCount} transfer bank, {summary.ewalletCount} e-wallet/QRIS
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-[0_2px_8px_rgba(0,0,0,0.02)] flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[11px] font-mono uppercase tracking-wider text-slate-600 font-semibold">
                Ucapan Terima Kasih
              </span>
              <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                <HeartHandshake className="w-4 h-4" />
              </div>
            </div>
            <div className="text-xl sm:text-2xl font-bold text-slate-900 font-mono tabular-nums tracking-tight">
              {summary.thankedCount} / {summary.totalCount}
            </div>
            <div className="text-[11px] text-slate-600 mt-1">
              {summary.unthankedCount} belum diberi ucapan
            </div>
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-100">
            <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                style={{ width: `${thankedPercent}%` }}
                className="h-full bg-emerald-700 rounded-full transition-all duration-300"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Rincian per Pihak Mempelai */}
      {records.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200/80 px-5 py-3.5 shadow-[0_2px_8px_rgba(0,0,0,0.02)] flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="font-semibold text-slate-700">Rincian Nominal per Pihak:</span>
          <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-slate-700">
            <span>
              Pihak Pria: <strong className="text-slate-900">{formatRupiah(summary.priaAmount)}</strong>
            </span>
            <span>
              Pihak Wanita: <strong className="text-slate-900">{formatRupiah(summary.wanitaAmount)}</strong>
            </span>
            <span>
              Bersama: <strong className="text-slate-900">{formatRupiah(summary.bersamaAmount)}</strong>
            </span>
          </div>
        </div>
      )}

      {/* Feedback & Error Banner */}
      <div aria-live="polite" className="space-y-2">
        {loadError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs sm:text-sm text-rose-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Gagal memuat catatan angpao dari server</p>
                <p className="text-rose-800 mt-0.5">{loadError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onReload()}
              className={`min-h-[44px] px-4 py-2 rounded-xl bg-white border border-rose-300 hover:bg-rose-100 text-rose-900 font-semibold text-xs shrink-0 cursor-pointer ${focusRing}`}
            >
              Coba Muat Ulang
            </button>
          </div>
        )}

        {formError && !formOpen && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs sm:text-sm text-rose-900 flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
            <div className="flex-1">{formError}</div>
            <button
              type="button"
              onClick={() => setFormError("")}
              className={`p-1 rounded-lg text-rose-700 hover:bg-rose-100 cursor-pointer ${focusRing}`}
              aria-label="Tutup pesan kesalahan"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {notice && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs sm:text-sm text-emerald-900 flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <div className="flex-1">{notice}</div>
            <button
              type="button"
              onClick={() => setNotice("")}
              className={`p-1 rounded-lg text-emerald-700 hover:bg-emerald-100 cursor-pointer ${focusRing}`}
              aria-label="Tutup pemberitahuan"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Form Tambah / Edit Angpao */}
      {formOpen && (
        <form
          onSubmit={handleSubmit}
          aria-busy={busyKey === "save"}
          className="bg-white rounded-2xl border border-slate-300 p-5 sm:p-6 shadow-sm space-y-5"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-base sm:text-lg font-bold text-slate-900">
                {editingId ? "Edit Catatan Angpao" : "Catat Angpao Baru"}
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Tekan Escape untuk menutup formulir tanpa menyimpan.
              </p>
            </div>
            <button
              type="button"
              disabled={busyKey === "save"}
              onClick={closeForm}
              className={`min-h-[44px] min-w-[44px] rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center cursor-pointer ${focusRing}`}
              aria-label="Tutup formulir"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {formError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs sm:text-sm text-rose-900 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          {/* Pilih Tamu Terdaftar (Opsional) */}
          {guests.length > 0 && (
            <div>
              <label
                htmlFor={`${formId}-guest`}
                className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
              >
                Ambil dari Daftar Tamu (Opsional)
              </label>
              <select
                id={`${formId}-guest`}
                value={draft.guestId || ""}
                disabled={busyKey === "save"}
                onChange={(e) => handleSelectGuest(e.target.value)}
                className={`w-full min-h-[44px] px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-xl text-slate-900 ${focusRing}`}
              >
                <option value="">Ketik manual (tidak ditautkan ke daftar tamu)</option>
                {guests.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} {g.category ? `(${g.category})` : ""}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor={`${formId}-donor`}
                className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
              >
                Nama Pemberi <span className="text-rose-700">*</span>
              </label>
              <input
                ref={donorInputRef}
                id={`${formId}-donor`}
                required
                maxLength={150}
                disabled={busyKey === "save"}
                value={draft.donorName}
                onChange={(e) => setDraft({ ...draft, donorName: e.target.value })}
                placeholder="Nama sesuai amplop atau rekening"
                className={`w-full min-h-[44px] px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-500 ${focusRing}`}
              />
            </div>

            <div>
              <label
                htmlFor={`${formId}-phone`}
                className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
              >
                Nomor WhatsApp (Opsional)
              </label>
              <input
                id={`${formId}-phone`}
                type="tel"
                inputMode="tel"
                disabled={busyKey === "save"}
                value={draft.donorPhone}
                onChange={(e) => setDraft({ ...draft, donorPhone: e.target.value })}
                placeholder="081234567890"
                className={`w-full min-h-[44px] px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-500 ${focusRing}`}
              />
              <span className="block mt-1 text-[11px] text-slate-600">
                Memudahkan kirim ucapan terima kasih lewat WhatsApp.
              </span>
            </div>
          </div>

          {/* Pilihan Metode Pemberian */}
          <fieldset>
            <legend className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
              Metode Pemberian
            </legend>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {ANGPAO_METHODS.map((option) => {
                const active = draft.method === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    disabled={busyKey === "save"}
                    onClick={() => setDraft({ ...draft, method: option.value })}
                    aria-pressed={active}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                      active
                        ? "bg-slate-900 text-white border-slate-900"
                        : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                    } ${focusRing}`}
                  >
                    <MethodIcon method={option.value} className="w-4 h-4 shrink-0" />
                    <span>{option.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Nominal & Pilihan Cepat */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor={`${formId}-amount`}
                className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
              >
                {draft.method === "gift" ? "Perkiraan Nilai (Rp, Opsional)" : "Nominal (Rp) *"}
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-mono font-bold text-slate-600">
                  Rp
                </span>
                <input
                  id={`${formId}-amount`}
                  type="text"
                  inputMode="numeric"
                  disabled={busyKey === "save"}
                  value={draft.amountInput}
                  onChange={(e) =>
                    setDraft({ ...draft, amountInput: formatNominalDigits(e.target.value) })
                  }
                  placeholder="0"
                  className={`w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm font-mono font-bold bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-500 ${focusRing}`}
                />
              </div>
              <div className="flex flex-wrap gap-1.5 mt-2">
                {QUICK_NOMINALS.map((val) => (
                  <button
                    key={val}
                    type="button"
                    disabled={busyKey === "save"}
                    onClick={() =>
                      setDraft({ ...draft, amountInput: formatNominalDigits(String(val)) })
                    }
                    className={`min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[11px] font-mono font-semibold text-slate-800 cursor-pointer ${focusRing}`}
                  >
                    {formatRupiah(val)}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor={`${formId}-side`}
                className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
              >
                Pihak / Sumber Tamu
              </label>
              <select
                id={`${formId}-side`}
                disabled={busyKey === "save"}
                value={draft.side}
                onChange={(e) => setDraft({ ...draft, side: e.target.value as AngpaoSide })}
                className={`w-full min-h-[44px] px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-xl text-slate-900 ${focusRing}`}
              >
                {ANGPAO_SIDES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor={`${formId}-code`}
                className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
              >
                {draft.method === "cash"
                  ? "Nomor / Kode Amplop"
                  : draft.method === "transfer"
                  ? "Nama Bank / Rekening Tujuan"
                  : draft.method === "ewallet"
                  ? "Platform E-Wallet / QRIS"
                  : "Kode / Lokasi Simpan Kado"}
              </label>
              <input
                id={`${formId}-code`}
                maxLength={60}
                disabled={busyKey === "save"}
                value={draft.envelopeCode}
                onChange={(e) => setDraft({ ...draft, envelopeCode: e.target.value })}
                placeholder={
                  draft.method === "cash"
                    ? "Misal: Amplop #014 atau Kotak A"
                    : draft.method === "transfer"
                    ? "Misal: BCA atau Mandiri"
                    : draft.method === "ewallet"
                    ? "Misal: QRIS / GoPay / Dana"
                    : "Misal: Meja Kado #2"
                }
                className={`w-full min-h-[44px] px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-500 ${focusRing}`}
              />
            </div>

            <div>
              <label
                htmlFor={`${formId}-date`}
                className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
              >
                Tanggal Diterima
              </label>
              <input
                id={`${formId}-date`}
                type="date"
                required
                disabled={busyKey === "save"}
                value={draft.receivedDate}
                onChange={(e) => setDraft({ ...draft, receivedDate: e.target.value })}
                className={`w-full min-h-[44px] px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-xl text-slate-900 ${focusRing}`}
              />
            </div>
          </div>

          {draft.method === "gift" && (
            <div>
              <label
                htmlFor={`${formId}-gift-desc`}
                className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
              >
                Deskripsi Kado Barang <span className="text-rose-700">*</span>
              </label>
              <input
                id={`${formId}-gift-desc`}
                maxLength={250}
                disabled={busyKey === "save"}
                value={draft.giftDescription}
                onChange={(e) => setDraft({ ...draft, giftDescription: e.target.value })}
                placeholder="Misal: Set piring keramik, bedcover, atau peralatan dapur"
                className={`w-full min-h-[44px] px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-500 ${focusRing}`}
              />
            </div>
          )}

          <div>
            <label
              htmlFor={`${formId}-notes`}
              className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
            >
              Catatan Tambahan (Opsional)
            </label>
            <textarea
              id={`${formId}-notes`}
              rows={2}
              maxLength={1000}
              disabled={busyKey === "save"}
              value={draft.notes}
              onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              placeholder="Catatan keterangan amplop, menitipkan lewat siapa, atau detail lainnya"
              className={`w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-500 ${focusRing}`}
            />
          </div>

          <div className="flex items-center gap-2.5">
            <input
              id={`${formId}-thanked`}
              type="checkbox"
              disabled={busyKey === "save"}
              checked={draft.isThanked}
              onChange={(e) => setDraft({ ...draft, isThanked: e.target.checked })}
              className={`w-5 h-5 rounded border-slate-300 text-slate-900 cursor-pointer ${focusRing}`}
            />
            <label htmlFor={`${formId}-thanked`} className="text-sm text-slate-800 font-medium cursor-pointer">
              Sudah diberi ucapan terima kasih
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={busyKey === "save"}
              onClick={closeForm}
              className={`min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold cursor-pointer ${focusRing}`}
            >
              Batal
            </button>

            {!editingId && (
              <button
                type="submit"
                disabled={busyKey === "save"}
                onClick={() => setKeepAdding(true)}
                className={`min-h-[44px] px-4 py-2 rounded-xl border border-slate-900 bg-white hover:bg-slate-50 text-slate-900 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 ${focusRing}`}
              >
                {busyKey === "save" && keepAdding && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Simpan &amp; Catat Lagi</span>
              </button>
            )}

            <button
              type="submit"
              disabled={busyKey === "save"}
              onClick={() => setKeepAdding(false)}
              className={`min-h-[44px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 ${focusRing}`}
            >
              {busyKey === "save" && !keepAdding && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{editingId ? "Simpan Perubahan" : "Simpan Catatan"}</span>
            </button>
          </div>
        </form>
      )}

      {/* Filter & Search Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.02)] space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Cari nama, kode amplop, catatan..."
              aria-label="Cari catatan angpao"
              className={`w-full min-h-[44px] pl-10 pr-3.5 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm text-slate-900 placeholder:text-slate-500 bg-slate-50/50 ${focusRing}`}
            />
          </div>

          <select
            value={methodFilter}
            onChange={(e) => {
              setMethodFilter(e.target.value as "all" | AngpaoMethod);
              setPage(0);
            }}
            aria-label="Filter metode angpao"
            className={`min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm text-slate-800 bg-white ${focusRing}`}
          >
            <option value="all">Semua Metode</option>
            {ANGPAO_METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>

          <select
            value={sideFilter}
            onChange={(e) => {
              setSideFilter(e.target.value as "all" | AngpaoSide);
              setPage(0);
            }}
            aria-label="Filter pihak mempelai"
            className={`min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm text-slate-800 bg-white ${focusRing}`}
          >
            <option value="all">Semua Pihak</option>
            {ANGPAO_SIDES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>

          <select
            value={thankedFilter}
            onChange={(e) => {
              setThankedFilter(e.target.value as "all" | "thanked" | "pending");
              setPage(0);
            }}
            aria-label="Filter status terima kasih"
            className={`min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm text-slate-800 bg-white ${focusRing}`}
          >
            <option value="all">Semua Status Terima Kasih</option>
            <option value="pending">Belum Dibalas</option>
            <option value="thanked">Sudah Dibalas</option>
          </select>
        </div>

        {hasActiveFilter && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-600">
            <span>
              Menampilkan <strong className="text-slate-900">{filteredRecords.length}</strong> catatan
              (Total: <strong className="font-mono text-slate-900">{formatRupiah(filteredTotalAmount)}</strong>)
            </span>
            <button
              type="button"
              onClick={resetFilters}
              className={`min-h-[36px] px-3 py-1 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 font-semibold cursor-pointer ${focusRing}`}
            >
              Reset Filter
            </button>
          </div>
        )}
      </div>

      {/* Data Table & States */}
      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-[0_2px_12px_rgba(0,0,0,0.03)]">
        {loading && records.length === 0 ? (
          <div role="status" className="p-12 text-center space-y-3">
            <Loader2 className="w-7 h-7 mx-auto text-slate-700 animate-spin" />
            <p className="text-sm font-semibold text-slate-900">Memuat catatan angpao dari server...</p>
            <p className="text-xs text-slate-600">Harap tunggu sebentar.</p>
          </div>
        ) : records.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <div className="w-12 h-12 mx-auto rounded-full bg-slate-100 text-slate-700 flex items-center justify-center">
              <Wallet className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <p className="font-bold text-base text-slate-900">Belum ada catatan angpao</p>
              <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto">
                Mulai catat amplop fisik yang diterima di kotak angpao, transfer bank, QRIS, atau kado dari tamu agar mudah direkap.
              </p>
            </div>
            <button
              type="button"
              onClick={openCreateForm}
              className={`min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer ${focusRing}`}
            >
              <Plus className="w-4 h-4 text-amber-300" />
              <span>Catat Angpao Pertama</span>
            </button>
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <Search className="w-8 h-8 mx-auto text-slate-500" />
            <div className="space-y-1">
              <p className="font-bold text-sm text-slate-900">
                Tidak ada catatan yang sesuai pencarian atau filter
              </p>
              <p className="text-xs text-slate-600">
                Ubah kata kunci pencarian atau setel ulang filter untuk melihat semua catatan.
              </p>
            </div>
            <button
              type="button"
              onClick={resetFilters}
              className={`min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer ${focusRing}`}
            >
              Reset Filter
            </button>
          </div>
        ) : (
          <>
            {/* Desktop Table (md+) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-mono uppercase tracking-wider text-[10px] font-bold">
                  <tr>
                    <th className="py-3.5 px-5">Pemberi</th>
                    <th className="py-3.5 px-4">Metode &amp; Kode</th>
                    <th className="py-3.5 px-4">Pihak</th>
                    <th className="py-3.5 px-4 text-right">Nominal / Kado</th>
                    <th className="py-3.5 px-4">Tanggal</th>
                    <th className="py-3.5 px-4 text-center">Terima Kasih</th>
                    <th className="py-3.5 px-5 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleRecords.map((record) => {
                    const isDeleting = busyKey === `delete_${record.id}`;
                    const isThanking = busyKey === `thank_${record.id}`;
                    return (
                      <tr key={record.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3.5 px-5 max-w-[260px]">
                          <div className="font-semibold text-sm text-slate-900 truncate">
                            {record.donorName}
                          </div>
                          <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-2 mt-0.5">
                            {record.donorPhone && (
                              <span className="font-mono">{record.donorPhone}</span>
                            )}
                            {record.notes && (
                              <span className="truncate max-w-[200px]" title={record.notes}>
                                {record.notes}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${getMethodBadgeClass(
                              record.method
                            )}`}
                          >
                            <MethodIcon method={record.method} className="w-3.5 h-3.5 shrink-0" />
                            <span>{getAngpaoMethodLabel(record.method)}</span>
                          </span>
                          {record.envelopeCode && (
                            <div className="text-[11px] font-mono text-slate-600 mt-1">
                              {record.envelopeCode}
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-slate-700 font-medium">
                          {getAngpaoSideLabel(record.side)}
                        </td>

                        <td className="py-3.5 px-4 text-right">
                          {record.amount > 0 ? (
                            <span className="font-mono tabular-nums font-bold text-sm text-emerald-800">
                              {formatRupiah(record.amount)}
                            </span>
                          ) : (
                            <span className="text-xs font-semibold text-slate-700">Kado Barang</span>
                          )}
                          {record.giftDescription && (
                            <div className="text-[11px] text-slate-600 mt-0.5">
                              {record.giftDescription}
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                          {new Date(record.receivedAt).toLocaleDateString("id-ID", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                          })}
                        </td>

                        <td className="py-3.5 px-4 text-center">
                          <button
                            type="button"
                            disabled={isThanking}
                            onClick={() => handleToggleThanked(record)}
                            aria-pressed={record.isThanked}
                            className={`min-h-[36px] px-3 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                              record.isThanked
                                ? "bg-emerald-50 text-emerald-900 border-emerald-300 hover:bg-emerald-100"
                                : "bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100"
                            } ${focusRing}`}
                          >
                            {isThanking ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : record.isThanked ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : null}
                            <span>{record.isThanked ? "Sudah" : "Belum"}</span>
                          </button>
                        </td>

                        <td className="py-3.5 px-5">
                          <div className="flex items-center justify-end gap-1.5">
                            {record.donorPhone && (
                              <button
                                type="button"
                                onClick={() => handleSendWhatsAppThankYou(record)}
                                className={`min-h-[36px] min-w-[36px] px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${focusRing}`}
                                title="Kirim ucapan terima kasih via WhatsApp"
                                aria-label={`Kirim ucapan WhatsApp ke ${record.donorName}`}
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                <span>WA</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditForm(record)}
                              className={`min-h-[36px] min-w-[36px] p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center cursor-pointer ${focusRing}`}
                              title="Edit catatan angpao"
                              aria-label={`Edit catatan ${record.donorName}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => handleDelete(record)}
                              className={`min-h-[36px] min-w-[36px] p-2 rounded-lg border border-slate-200 text-slate-700 hover:text-rose-800 hover:bg-rose-50 hover:border-rose-200 inline-flex items-center justify-center cursor-pointer disabled:opacity-50 ${focusRing}`}
                              title="Hapus catatan angpao"
                              aria-label={`Hapus catatan ${record.donorName}`}
                            >
                              {isDeleting ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card View (< md) */}
            <div className="md:hidden divide-y divide-slate-200">
              {visibleRecords.map((record) => {
                const isDeleting = busyKey === `delete_${record.id}`;
                const isThanking = busyKey === `thank_${record.id}`;
                return (
                  <article key={record.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h4 className="font-bold text-sm text-slate-900 break-words">
                          {record.donorName}
                        </h4>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {getAngpaoSideLabel(record.side)}
                          {record.donorPhone ? ` · ${record.donorPhone}` : ""}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        {record.amount > 0 ? (
                          <span className="font-mono tabular-nums font-bold text-sm text-emerald-800">
                            {formatRupiah(record.amount)}
                          </span>
                        ) : (
                          <span className="text-xs font-bold text-slate-800">Kado Barang</span>
                        )}
                        <div className="text-[11px] font-mono text-slate-600 mt-0.5">
                          {new Date(record.receivedAt).toLocaleDateString("id-ID", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                          })}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${getMethodBadgeClass(
                          record.method
                        )}`}
                      >
                        <MethodIcon method={record.method} className="w-3.5 h-3.5" />
                        <span>{getAngpaoMethodLabel(record.method)}</span>
                      </span>
                      {record.envelopeCode && (
                        <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-mono text-slate-800">
                          {record.envelopeCode}
                        </span>
                      )}
                    </div>

                    {(record.giftDescription || record.notes) && (
                      <div className="text-xs text-slate-700 bg-slate-50 rounded-xl border border-slate-200 p-3 space-y-1">
                        {record.giftDescription && (
                          <p className="font-semibold text-slate-900">{record.giftDescription}</p>
                        )}
                        {record.notes && <p>{record.notes}</p>}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        disabled={isThanking}
                        onClick={() => handleToggleThanked(record)}
                        aria-pressed={record.isThanked}
                        className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                          record.isThanked
                            ? "bg-emerald-50 text-emerald-900 border-emerald-300"
                            : "bg-amber-50 text-amber-900 border-amber-300"
                        } ${focusRing}`}
                      >
                        {isThanking ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : record.isThanked ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : null}
                        <span>{record.isThanked ? "Sudah Dibalas" : "Tandai Dibalas"}</span>
                      </button>

                      <div className="flex items-center gap-2">
                        {record.donorPhone && (
                          <button
                            type="button"
                            onClick={() => handleSendWhatsAppThankYou(record)}
                            className={`min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${focusRing}`}
                          >
                            <MessageCircle className="w-4 h-4" />
                            <span>Kirim WA</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditForm(record)}
                          className={`min-h-[44px] min-w-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${focusRing}`}
                          aria-label={`Edit catatan ${record.donorName}`}
                        >
                          <Pencil className="w-4 h-4" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => handleDelete(record)}
                          className={`min-h-[44px] min-w-[44px] px-3 py-2 rounded-xl border border-rose-200 bg-white hover:bg-rose-50 text-rose-800 text-xs font-semibold inline-flex items-center justify-center cursor-pointer disabled:opacity-50 ${focusRing}`}
                          aria-label={`Hapus catatan ${record.donorName}`}
                        >
                          {isDeleting ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Trash2 className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>

            {/* Pagination */}
            {pageCount > 1 && (
              <div className="px-5 py-3.5 border-t border-slate-200 flex items-center justify-between gap-3 text-xs text-slate-700">
                <span className="font-mono">
                  Halaman {activePage + 1} dari {pageCount}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={activePage === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${focusRing}`}
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Sebelumnya</span>
                  </button>
                  <button
                    type="button"
                    disabled={activePage >= pageCount - 1}
                    onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${focusRing}`}
                  >
                    <span>Berikutnya</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
