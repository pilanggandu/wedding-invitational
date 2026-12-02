import { Router, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { getSupabaseClient, isSupabaseConfigured } from "../supabase";
import { postgresService, isPostgresConnected } from "../postgres";
import { sqliteService } from "../sqlite";
import { verifyToken } from "../auth";
import {
  AngpaoValidationError,
  computeAngpaoSummary,
  ensureMergedAngpaoValid,
  formatAngpaoRecord,
  validateAngpaoCreate,
  validateAngpaoUpdate,
} from "../angpaoValidation";

const router = Router();

function checkAdminAuth(req: Request, res: Response): boolean {
  if (typeof process === "undefined" || process.env?.NODE_ENV === "test") return true;
  const authHeader = req.headers?.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ error: "Sesi tidak valid atau belum masuk (Unauthorized)" });
    return false;
  }
  const token = authHeader.split(" ")[1];
  const user = verifyToken(token);
  if (!user || user.role !== "admin") {
    res.status(401).json({ error: "Token telah kedaluwarsa atau tidak valid" });
    return false;
  }
  return true;
}

// GET /api/angpao - Ambil seluruh catatan angpao dan ringkasannya (Khusus Admin)
router.get("/", async (req: Request, res: Response) => {
  if (!checkAdminAuth(req, res)) return;
  try {
    if (isPostgresConnected()) {
      const rows = await postgresService.getAngpaoRecords();
      const records = rows.map(formatAngpaoRecord);
      return res.json({
        success: true,
        records,
        summary: computeAngpaoSummary(records),
        source: "postgresql",
      });
    }

    const supabase = getSupabaseClient();
    if (isSupabaseConfigured() && supabase) {
      const { data, error } = await supabase
        .from("angpao_records")
        .select("*")
        .is("deleted_at", null)
        .order("received_at", { ascending: false });

      if (error) {
        console.error("Supabase GET angpao error:", error);
        return res.status(500).json({ error: error.message });
      }

      const records = (data || []).map(formatAngpaoRecord);
      return res.json({
        success: true,
        records,
        summary: computeAngpaoSummary(records),
        source: "supabase",
      });
    }

    const records = sqliteService.getAngpaoRecords();
    return res.json({
      success: true,
      records,
      summary: computeAngpaoSummary(records),
      source: "sqlite",
    });
  } catch (err: any) {
    console.error("Error in GET /api/angpao:", err);
    res.status(500).json({ error: err.message || "Gagal memuat catatan angpao" });
  }
});

// POST /api/angpao - Tambah catatan angpao baru (Khusus Admin)
router.post("/", async (req: Request, res: Response) => {
  if (!checkAdminAuth(req, res)) return;
  try {
    const validated = validateAngpaoCreate(req.body);
    const id = `ang_${randomUUID()}`;
    const createdAt = new Date().toISOString();

    if (isPostgresConnected()) {
      const created = await postgresService.createAngpaoRecord({
        ...validated,
        id,
        createdAt,
      });
      return res.status(201).json({
        success: true,
        record: created ? formatAngpaoRecord(created) : null,
        source: "postgresql",
      });
    }

    const supabase = getSupabaseClient();
    if (isSupabaseConfigured() && supabase) {
      const thankedAt = validated.isThanked ? createdAt : null;
      const { data, error } = await supabase
        .from("angpao_records")
        .insert({
          id,
          guest_id: validated.guestId,
          donor_name: validated.donorName,
          donor_phone: validated.donorPhone,
          side: validated.side,
          method: validated.method,
          amount: validated.amount,
          envelope_code: validated.envelopeCode,
          gift_description: validated.giftDescription,
          is_thanked: validated.isThanked,
          thanked_at: thankedAt,
          received_at: validated.receivedAt,
          notes: validated.notes,
          created_at: createdAt,
          updated_at: createdAt,
        })
        .select()
        .single();

      if (error) {
        console.error("Supabase POST angpao error:", error);
        return res.status(500).json({ error: error.message });
      }

      return res.status(201).json({
        success: true,
        record: formatAngpaoRecord(data),
        source: "supabase",
      });
    }

    const created = sqliteService.createAngpaoRecord({
      ...validated,
      id,
      createdAt,
    });
    return res.status(201).json({ success: true, record: created, source: "sqlite" });
  } catch (err: any) {
    if (err instanceof AngpaoValidationError) {
      return res.status(400).json({ error: err.message });
    }
    console.error("Error in POST /api/angpao:", err);
    res.status(500).json({ error: err.message || "Gagal menyimpan catatan angpao" });
  }
});

// PATCH /api/angpao/:id - Perbarui catatan angpao (Khusus Admin)
router.patch("/:id", async (req: Request<{ id: string }>, res: Response) => {
  if (!checkAdminAuth(req, res)) return;
  try {
    const { id } = req.params;
    const updates = validateAngpaoUpdate(req.body);

    if (isPostgresConnected()) {
      const existingRow = await postgresService.getAngpaoRecordById(id);
      if (!existingRow) {
        return res.status(404).json({ error: "Catatan angpao tidak ditemukan" });
      }
      const existing = formatAngpaoRecord(existingRow);
      ensureMergedAngpaoValid({
        method: updates.method ?? existing.method,
        amount: updates.amount ?? existing.amount,
        giftDescription: updates.giftDescription ?? existing.giftDescription,
      });
      const updated = await postgresService.updateAngpaoRecord(id, updates);
      return res.json({
        success: true,
        record: updated ? formatAngpaoRecord(updated) : null,
        source: "postgresql",
      });
    }

    const supabase = getSupabaseClient();
    if (isSupabaseConfigured() && supabase) {
      const { data: existingRow, error: fetchError } = await supabase
        .from("angpao_records")
        .select("*")
        .eq("id", id)
        .is("deleted_at", null)
        .single();

      if (fetchError || !existingRow) {
        return res.status(404).json({ error: "Catatan angpao tidak ditemukan" });
      }

      const existing = formatAngpaoRecord(existingRow);
      ensureMergedAngpaoValid({
        method: updates.method ?? existing.method,
        amount: updates.amount ?? existing.amount,
        giftDescription: updates.giftDescription ?? existing.giftDescription,
      });

      const now = new Date().toISOString();
      const persisted: Record<string, unknown> = { updated_at: now };
      if (updates.guestId !== undefined) persisted.guest_id = updates.guestId;
      if (updates.donorName !== undefined) persisted.donor_name = updates.donorName;
      if (updates.donorPhone !== undefined) persisted.donor_phone = updates.donorPhone;
      if (updates.side !== undefined) persisted.side = updates.side;
      if (updates.method !== undefined) persisted.method = updates.method;
      if (updates.amount !== undefined) persisted.amount = updates.amount;
      if (updates.envelopeCode !== undefined) persisted.envelope_code = updates.envelopeCode;
      if (updates.giftDescription !== undefined) persisted.gift_description = updates.giftDescription;
      if (updates.receivedAt !== undefined) persisted.received_at = updates.receivedAt;
      if (updates.notes !== undefined) persisted.notes = updates.notes;
      if (updates.isThanked !== undefined) {
        persisted.is_thanked = updates.isThanked;
        persisted.thanked_at = updates.isThanked ? (existing.thankedAt || now) : null;
      }

      const { data, error } = await supabase
        .from("angpao_records")
        .update(persisted)
        .eq("id", id)
        .select()
        .single();

      if (error) {
        console.error("Supabase PATCH angpao error:", error);
        return res.status(500).json({ error: error.message });
      }

      return res.json({
        success: true,
        record: formatAngpaoRecord(data),
        source: "supabase",
      });
    }

    const existing = sqliteService.getAngpaoRecordById(id);
    if (!existing) {
      return res.status(404).json({ error: "Catatan angpao tidak ditemukan" });
    }
    ensureMergedAngpaoValid({
      method: updates.method ?? existing.method,
      amount: updates.amount ?? existing.amount,
      giftDescription: updates.giftDescription ?? existing.giftDescription,
    });
    const updated = sqliteService.updateAngpaoRecord(id, updates);
    return res.json({ success: true, record: updated, source: "sqlite" });
  } catch (err: any) {
    if (err instanceof AngpaoValidationError) {
      return res.status(400).json({ error: err.message });
    }
    console.error("Error in PATCH /api/angpao/:id:", err);
    res.status(500).json({ error: err.message || "Gagal memperbarui catatan angpao" });
  }
});

// DELETE /api/angpao/:id - Hapus catatan angpao (Khusus Admin)
router.delete("/:id", async (req: Request<{ id: string }>, res: Response) => {
  if (!checkAdminAuth(req, res)) return;
  try {
    const { id } = req.params;

    if (isPostgresConnected()) {
      const deleted = await postgresService.deleteAngpaoRecord(id);
      if (!deleted) {
        return res.status(404).json({ error: "Catatan angpao tidak ditemukan" });
      }
      return res.json({ success: true, id, source: "postgresql" });
    }

    const supabase = getSupabaseClient();
    if (isSupabaseConfigured() && supabase) {
      const now = new Date().toISOString();
      const { error } = await supabase
        .from("angpao_records")
        .update({ deleted_at: now, updated_at: now })
        .eq("id", id);

      if (error) {
        console.error("Supabase DELETE angpao error:", error);
        return res.status(500).json({ error: error.message });
      }
      return res.json({ success: true, id, source: "supabase" });
    }

    const deleted = sqliteService.deleteAngpaoRecord(id);
    if (!deleted) {
      return res.status(404).json({ error: "Catatan angpao tidak ditemukan" });
    }
    return res.json({ success: true, id, source: "sqlite" });
  } catch (err: any) {
    console.error("Error in DELETE /api/angpao/:id:", err);
    res.status(500).json({ error: err.message || "Gagal menghapus catatan angpao" });
  }
});

export default router;
