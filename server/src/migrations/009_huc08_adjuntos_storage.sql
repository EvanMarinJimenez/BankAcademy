-- ============================================================
-- MIGRACIÓN 009: Adjuntos en el chat (HUC08) y archivos en Supabase Storage
-- ============================================================

-- 1. Datos del archivo adjunto de cada mensaje
ALTER TABLE public.mensaje
  ADD COLUMN IF NOT EXISTS adjunto_url TEXT,
  ADD COLUMN IF NOT EXISTS adjunto_nombre TEXT,
  ADD COLUMN IF NOT EXISTS adjunto_tipo VARCHAR(100);

-- 2. Buckets de Storage. Solo el servidor (service role) sube y borra archivos;
--    la lectura es pública con URLs de nombre aleatorio.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('adjuntos', 'adjuntos', true, 5242880,
   ARRAY['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']),
  ('grabaciones', 'grabaciones', true, 52428800,
   ARRAY['audio/webm', 'audio/mp4'])
ON CONFLICT (id) DO NOTHING;

-- 3. Recargar caché del schema en Supabase API
NOTIFY pgrst, 'reload schema';
