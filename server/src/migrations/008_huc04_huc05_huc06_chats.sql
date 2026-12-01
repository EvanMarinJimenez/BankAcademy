-- ============================================================
-- MIGRACIÓN 008: Columnas y configuración para chats (HUC04, HUC05, HUC06)
-- Ejecutar en Supabase SQL Editor
-- ============================================================
-- Reutiliza las tablas existentes: chat, participante_chat, mensaje,
-- simulacion y configuracion. No crea tablas nuevas.
-- Es seguro ejecutarla múltiples veces.

-- 1. participante_chat: vincular participantes con profiles (UUID) y rol
ALTER TABLE public.participante_chat
  ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE public.participante_chat
  ADD COLUMN IF NOT EXISTS rol_chat VARCHAR(30) DEFAULT 'agente';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'participante_chat'
      AND column_name = 'id_usuario'
      AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.participante_chat ALTER COLUMN id_usuario DROP NOT NULL;
  END IF;
END $$;

-- 2. mensaje: vincular emisor con profiles (UUID) y rol del emisor
ALTER TABLE public.mensaje
  ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.mensaje
  ADD COLUMN IF NOT EXISTS emisor_rol VARCHAR(20) DEFAULT 'agente';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'mensaje'
      AND column_name = 'id_emisor'
      AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.mensaje ALTER COLUMN id_emisor DROP NOT NULL;
  END IF;
END $$;

-- 3. Índices para consultas frecuentes de chats y mensajes
CREATE INDEX IF NOT EXISTS idx_chat_id_simulacion
  ON public.chat(id_simulacion);

CREATE INDEX IF NOT EXISTS idx_chat_estado
  ON public.chat(estado);

CREATE INDEX IF NOT EXISTS idx_part_chat_id_chat
  ON public.participante_chat(id_chat);

CREATE INDEX IF NOT EXISTS idx_part_chat_profile_id
  ON public.participante_chat(profile_id);

CREATE INDEX IF NOT EXISTS idx_mensaje_id_chat_fecha
  ON public.mensaje(id_chat, fecha_envio);

CREATE INDEX IF NOT EXISTS idx_mensaje_profile_id
  ON public.mensaje(profile_id);

-- 4. Configuración global por defecto para tiempo máximo de espera (HUC06)
--    tiempo_max_respuesta_chat ya existe en la tabla configuracion; solo la aseguramos si falta.
INSERT INTO public.configuracion (nombre, valor, descripcion)
SELECT 'tiempo_max_respuesta_chat', '300', 'Tiempo máximo de respuesta de un mensaje en segundos'
WHERE NOT EXISTS (
  SELECT 1 FROM public.configuracion WHERE nombre = 'tiempo_max_respuesta_chat'
);

INSERT INTO public.configuracion (nombre, valor, descripcion)
SELECT 'alerta_preventiva_porcentaje_chat', '75', 'Porcentaje del tiempo máximo al que se muestra alerta preventiva en el chat'
WHERE NOT EXISTS (
  SELECT 1 FROM public.configuracion WHERE nombre = 'alerta_preventiva_porcentaje_chat'
);

INSERT INTO public.configuracion (nombre, valor, descripcion)
SELECT 'accion_tiempo_espera_chat', 'alerta', 'Acción al exceder el tiempo máximo de espera en chat: alerta o cerrar_chat'
WHERE NOT EXISTS (
  SELECT 1 FROM public.configuracion WHERE nombre = 'accion_tiempo_espera_chat'
);

-- 5. Recargar caché del schema en Supabase API
NOTIFY pgrst, 'reload schema';
