import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Note, Remote } from "./notebook";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

/** Undefined when the build had no .env: the note then stays on this device only. */
export const supabase = url && key ? createClient(url, key) : undefined;

const BUCKET = "note-images";

export function remoteFor(client: SupabaseClient, uid: string): Remote {
  return {
    async fetch() {
      const { data, error } = await client
        .from("notes")
        .select("id, body, image_path, conflict_of, rev, created_at")
        .eq("user_id", uid);
      if (error) throw error;
      return data as Note[];
    },

    async push({ id, body, image_path, conflict_of, rev, created_at }) {
      if (rev === 0) {
        const { error } = await client
          .from("notes")
          .insert({ user_id: uid, id, body, image_path, conflict_of, created_at, rev: 1 });
        if (error?.code === "23505") return false; // Another device created it first.
        if (error) throw error;
        return true;
      }
      const { data, error } = await client
        .from("notes")
        .update({ body, image_path, rev: rev + 1 })
        .eq("user_id", uid)
        .eq("id", id)
        .eq("rev", rev)
        .select("id");
      if (error) throw error;
      return data.length === 1;
    },

    async upload(path, dataUrl) {
      const bytes = Uint8Array.from(atob(dataUrl.split(",")[1]), (c) => c.charCodeAt(0));
      const { error } = await client.storage.from(BUCKET).upload(path, bytes, { contentType: "image/jpeg" });
      // Paths are random, so "already exists" means an earlier upload whose reply was lost.
      if (error && (error as { statusCode?: string }).statusCode !== "409") throw error;
    },

    async download(path) {
      const { data, error } = await client.storage.from(BUCKET).download(path);
      if (error) throw error;
      return toDataUrl(data);
    },
  };
}

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
