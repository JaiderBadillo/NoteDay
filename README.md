# OrNoteDay

Notas y tareas para Windows y Android (7 o posterior). Hecha con Tauri 2, TypeScript, SQLite y Supabase. Las notas se guardan como Markdown.

1. Ejecuta los archivos de `supabase/migrations`, en orden y una sola vez cada uno, en el SQL Editor de Supabase.
2. Copia `.env.example` como `.env` y pon la URL y la clave publicable (nunca la secreta).
3. En Supabase, Authentication > Sign In / Providers > Email, apaga `Confirm email`. Deja encendidos el proveedor Email y `Allow new users to sign up`. Las cuentas usan usuario y contraseña: por dentro cada usuario es una dirección `@ornoteday.invalid`, que no recibe correos.
4. `npm install`
5. Windows: `npm run tauri dev`. Android: `npm run tauri android build -- --debug --apk`.

Pruebas: `npm test`.

El nombre visible está solo en `productName` y el identificador solo en `identifier`, ambos en `src-tauri/tauri.conf.json`. El enlace que abre la app está en `plugins.deep-link`, en ese mismo archivo.

Editor: [Tiptap](https://tiptap.dev) (MIT). Letra: Schibsted Grotesk (OFL).
