import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { bytesOf } from "./images.ts";
import { FIELDS, type Remote, type Row } from "./notebook.ts";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

/** Undefined when the build had no .env: the notes then stay on this device only. */
export const supabase = url && key ? createClient(url, key, { auth: { detectSessionInUrl: false } }) : undefined;

/** True while the project has "Confirm email" on: accounts have no real address, so nobody could confirm one. */
export async function asksToConfirm(): Promise<boolean> {
  const reply = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } }).catch(() => undefined);
  // Without an answer, signing up reports the problem itself.
  return reply?.ok ? !(await reply.json()).mailer_autoconfirm : false;
}

const BUCKET = "note-images";
const PAGE = 1000; // The most rows Supabase returns at once.

/** True while a migration has not been run in Supabase. */
export const isOldSchema = (error: unknown) => ["PGRST205", "PGRST204", "42703", "42P01"].includes((error as { code?: string })?.code ?? "");

export function remoteFor(client: SupabaseClient, uid: string): Remote {
  return {
    async index(table) {
      const all: { id: string; rev: number }[] = [];
      for (;;) {
        const { data, error } = await client.from(table).select("id, rev").eq("user_id", uid).order("id").range(all.length, all.length + PAGE - 1);
        if (error) throw error;
        all.push(...data);
        if (data.length < PAGE) return all;
      }
    },

    async rows(table, ids) {
      const columns = ["id", "rev", "created_at", ...FIELDS[table], ...(table === "notes" ? ["image_path", "conflict_of"] : [])];
      const { data, error } = await client.from(table).select(columns.join(", ")).eq("user_id", uid).in("id", ids);
      if (error) throw error;
      return (data as unknown as Row[]).map((row) => {
        // Postgres writes dates its own way; the merge compares them as text.
        for (const f of ["trashed_at", "deleted_at", "done_at", "archived_at"]) if (row[f]) row[f] = new Date(row[f] as string).toISOString();
        // SQLite has no booleans.
        for (const f in row) if (typeof row[f] === "boolean") row[f] = Number(row[f]);
        return row;
      });
    },

    async push(table, row) {
      const fields = { ...Object.fromEntries(FIELDS[table].map((f) => [f, row[f]])), ...(table === "notes" ? { image_path: null } : {}) };
      if (row.rev === 0) {
        const extra = table === "notes" ? { conflict_of: row.conflict_of } : {};
        const { error } = await client.from(table).insert({ user_id: uid, id: row.id, created_at: row.created_at, ...extra, ...fields, rev: 1 });
        if (error?.code === "23505") return false; // Another device created it first.
        if (error) throw error;
        return true;
      }
      const { data, error } = await client
        .from(table)
        .update({ ...fields, rev: row.rev + 1 })
        .eq("user_id", uid)
        .eq("id", row.id)
        .eq("rev", row.rev)
        .select("id");
      if (error) throw error;
      return data.length === 1;
    },

    async upload(path, dataUrl) {
      const { error } = await client.storage.from(BUCKET).upload(path, bytesOf(dataUrl), { contentType: "image/jpeg" });
      // Paths are random, so "already exists" means an earlier upload whose reply was lost.
      if (error && (error as { statusCode?: string }).statusCode !== "409") throw error;
    },

    async download(path) {
      const { data, error } = await client.storage.from(BUCKET).download(path);
      if (error) throw error;
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(data);
      });
    },
  };
}

