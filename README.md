# NoteDay

Notas y tareas para Windows y Android (7 o posterior). Prueba técnica con Tauri 2, TypeScript y Supabase.

1. Ejecuta `supabase/migrations/20261226000000_init.sql` una vez en el SQL Editor de Supabase.
2. Copia `.env.example` como `.env` y pon la URL y la clave publicable (nunca la secreta).
3. `npm install`
4. Windows: `npm run tauri dev`. Android: `npm run tauri android build -- --debug --apk`.

Pruebas de sincronización: `npm test`.
