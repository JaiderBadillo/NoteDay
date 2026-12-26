# NoteDay

Notas y tareas para Windows y Android (7 o posterior). Hecha con Tauri 2, TypeScript, SQLite y Supabase. Las notas se guardan como Markdown.

1. Ejecuta los archivos de `supabase/migrations`, en orden y una sola vez cada uno, en el SQL Editor de Supabase.
2. Copia `.env.example` como `.env` y pon la URL y la clave publicable (nunca la secreta).
3. `npm install`
4. Windows: `npm run tauri dev`. Android: `npm run tauri android build -- --debug --apk`.

Pruebas: `npm test`.

El nombre visible está solo en `productName` y el identificador solo en `identifier`, ambos en `src-tauri/tauri.conf.json`.

Editor: [Tiptap](https://tiptap.dev) (MIT). Letra: Schibsted Grotesk (OFL).
