import { Router } from 'express'
import { supabaseAdmin } from '../lib/supabase.js'
import { subirArchivo, borrarArchivo, base64ABuffer } from '../lib/storage.js'

// Adjuntos permitidos (HUC08): tipo MIME → extensión
const TIPOS_ADJUNTO = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
}
const MAX_ADJUNTO = 5 * 1024 * 1024

const router = Router()

const DEFAULT_CONFIG = {
  tiempo_max_respuesta_chat: 300,
  alerta_preventiva_porcentaje_chat: 75,
  accion_tiempo_espera_chat: 'alerta',
}

// Convierte timestamps de Postgres `timestamp without time zone` (guardados en UTC vía toISOString)
// a milisegundos UTC evitando desfase con la zona horaria local.
function parseUtcMs(ts) {
  if (!ts) return NaN
  const str = String(ts).trim()
  const hasTz = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(str)
  return Date.parse(hasTz ? str : `${str}Z`)
}

async function getChatConfig() {
  const { data, error } = await supabaseAdmin
    .from('configuracion')
    .select('nombre, valor')
    .in('nombre', [
      'tiempo_max_respuesta_chat',
      'alerta_preventiva_porcentaje_chat',
      'accion_tiempo_espera_chat',
    ])

  if (error) {
    console.warn('No se pudo leer configuracion de chats, usando defaults:', error.message)
    return { ...DEFAULT_CONFIG }
  }

  const map = Object.fromEntries((data || []).map((row) => [row.nombre, row.valor]))
  const tiempoMax = Number(map.tiempo_max_respuesta_chat)
  const alertaPct = Number(map.alerta_preventiva_porcentaje_chat)
  const accion = map.accion_tiempo_espera_chat

  return {
    tiempo_max_respuesta_chat:
      Number.isFinite(tiempoMax) && tiempoMax >= 10 ? tiempoMax : DEFAULT_CONFIG.tiempo_max_respuesta_chat,
    alerta_preventiva_porcentaje_chat:
      Number.isFinite(alertaPct) && alertaPct >= 50 && alertaPct <= 95
        ? alertaPct
        : DEFAULT_CONFIG.alerta_preventiva_porcentaje_chat,
    accion_tiempo_espera_chat:
      accion === 'cerrar_chat' || accion === 'alerta' ? accion : DEFAULT_CONFIG.accion_tiempo_espera_chat,
  }
}

async function upsertConfigValue(nombre, valor, descripcion) {
  const { data: existing, error: findErr } = await supabaseAdmin
    .from('configuracion')
    .select('id_configuracion')
    .eq('nombre', nombre)
    .maybeSingle()

  if (findErr) throw new Error(findErr.message)

  if (existing) {
    const { error } = await supabaseAdmin
      .from('configuracion')
      .update({ valor: String(valor) })
      .eq('id_configuracion', existing.id_configuracion)
    if (error) throw new Error(error.message)
  } else {
    const { error } = await supabaseAdmin
      .from('configuracion')
      .insert({ nombre, valor: String(valor), descripcion })
    if (error) throw new Error(error.message)
  }
}

function calcularMetricasChat(mensajes = [], tiempoMaxRespuesta = DEFAULT_CONFIG.tiempo_max_respuesta_chat) {
  const mensajesCliente = mensajes.filter((m) => m.emisor_rol === 'cliente')
  const respondidos = mensajesCliente.filter((m) => m.fecha_respuesta != null)
  const pendientes = mensajesCliente.filter((m) => m.fecha_respuesta == null)
  const fueraDeTiempo = mensajesCliente.filter(
    (m) =>
      m.estado === 'fuera_de_tiempo' ||
      (m.tiempo_respuesta != null && Number(m.tiempo_respuesta) > tiempoMaxRespuesta)
  )

  const tiemposValidos = respondidos
    .map((m) => Number(m.tiempo_respuesta))
    .filter((t) => Number.isFinite(t) && t >= 0)

  const promedio =
    tiemposValidos.length > 0
      ? Math.round(tiemposValidos.reduce((acc, t) => acc + t, 0) / tiemposValidos.length)
      : null

  const maximo = tiemposValidos.length > 0 ? Math.max(...tiemposValidos) : null
  const ultimoPendiente = pendientes.length > 0 ? pendientes[0] : null

  return {
    tiempo_max_respuesta: tiempoMaxRespuesta,
    total_mensajes_cliente: mensajesCliente.length,
    respondidos: respondidos.length,
    pendientes: pendientes.length,
    fuera_de_tiempo: fueraDeTiempo.length,
    tiempo_respuesta_promedio: promedio,
    tiempo_respuesta_max: maximo,
    primer_pendiente: ultimoPendiente
      ? {
          id_mensaje: ultimoPendiente.id_mensaje,
          fecha_envio: ultimoPendiente.fecha_envio,
          estado: ultimoPendiente.estado,
        }
      : null,
  }
}

function formatSchemaError(error) {
  if (!error) return 'Error de base de datos'
  const msg = error.message || String(error)
  if (msg.includes('profile_id') || msg.includes('emisor_rol') || msg.includes('rol_chat')) {
    return 'Falta ejecutar la migración 008_huc04_huc05_huc06_chats.sql en Supabase SQL Editor.'
  }
  return msg
}

// ─── GET /api/chats/config ───────────────────────────────────────────────────
// HUC06: Obtener configuración global de tiempo máximo de espera
router.get('/config', async (_req, res) => {
  try {
    const config = await getChatConfig()
    return res.json({ config })
  } catch (err) {
    console.error('GET /api/chats/config:', err)
    return res.status(500).json({ error: 'Error al cargar la configuración de chats' })
  }
})

// ─── PUT /api/chats/config ───────────────────────────────────────────────────
// HUC06: Actualizar configuración global de tiempo máximo de espera
router.put('/config', async (req, res) => {
  try {
    const {
      tiempo_max_respuesta_chat,
      alerta_preventiva_porcentaje_chat,
      accion_tiempo_espera_chat,
    } = req.body

    if (tiempo_max_respuesta_chat !== undefined) {
      const val = Number(tiempo_max_respuesta_chat)
      if (!Number.isFinite(val) || val < 10 || val > 3600) {
        return res.status(400).json({
          error: 'El tiempo máximo de espera debe estar entre 10 y 3600 segundos.',
        })
      }
      await upsertConfigValue(
        'tiempo_max_respuesta_chat',
        Math.round(val),
        'Tiempo máximo de respuesta de un mensaje en segundos'
      )
    }

    if (alerta_preventiva_porcentaje_chat !== undefined) {
      const pct = Number(alerta_preventiva_porcentaje_chat)
      if (!Number.isFinite(pct) || pct < 50 || pct > 95) {
        return res.status(400).json({
          error: 'La alerta preventiva debe estar entre 50% y 95%.',
        })
      }
      await upsertConfigValue(
        'alerta_preventiva_porcentaje_chat',
        Math.round(pct),
        'Porcentaje del tiempo máximo al que se muestra alerta preventiva en el chat'
      )
    }

    if (accion_tiempo_espera_chat !== undefined) {
      if (!['alerta', 'cerrar_chat'].includes(accion_tiempo_espera_chat)) {
        return res.status(400).json({
          error: 'Acción inválida. Use "alerta" o "cerrar_chat".',
        })
      }
      await upsertConfigValue(
        'accion_tiempo_espera_chat',
        accion_tiempo_espera_chat,
        'Acción al exceder el tiempo máximo de espera en chat: alerta o cerrar_chat'
      )
    }

    const config = await getChatConfig()
    return res.json({ message: 'Configuración de espera actualizada', config })
  } catch (err) {
    console.error('PUT /api/chats/config:', err)
    return res.status(500).json({ error: err.message || 'Error al guardar configuración' })
  }
})

// ─── GET /api/chats/disponibles ──────────────────────────────────────────────
// Listar participantes con escenarios de chat/mixto asignados
router.get('/disponibles', async (_req, res) => {
  try {
    const { data: asignaciones, error: errAsig } = await supabaseAdmin
      .from('participante_simulacion')
      .select(`
        profile_id,
        simulacion:id_simulacion(id_simulacion, nombre, descripcion, tipo, estado, parametros),
        profiles:profile_id(id, first_name, last_name, email)
      `)
      .not('simulacion', 'is', null)

    if (errAsig) return res.status(400).json({ error: errAsig.message })

    const estadosVigentes = ['activa', 'programada']
    const activos = (asignaciones || []).filter(
      (a) =>
        (a.simulacion?.tipo === 'chat' || a.simulacion?.tipo === 'mixto') &&
        estadosVigentes.includes(a.simulacion?.estado) &&
        a.profiles
    )

    if (activos.length === 0) {
      return res.json({ disponibles: [] })
    }

    // Buscar chats en curso para saber qué participante ya tiene sesión abierta
    const { data: enCurso, error: errCurso } = await supabaseAdmin
      .from('participante_chat')
      .select('id_chat, profile_id, rol_chat, chat:id_chat(id_chat, id_simulacion, estado)')
      .not('profile_id', 'is', null)

    if (errCurso) {
      return res.status(400).json({ error: formatSchemaError(errCurso) })
    }

    const chatsActivosPorPerfil = new Map()
    ;(enCurso || []).forEach((pc) => {
      if (pc.chat?.estado === 'en_curso' && pc.rol_chat !== 'cliente') {
        chatsActivosPorPerfil.set(pc.profile_id, pc.chat.id_chat)
      }
    })

    const disponibles = activos.map((a) => ({
      participante: a.profiles,
      simulacion: a.simulacion,
      chat_en_curso_id: chatsActivosPorPerfil.get(a.profile_id) || null,
    }))

    return res.json({ disponibles })
  } catch (err) {
    console.error('GET /api/chats/disponibles:', err)
    return res.status(500).json({ error: 'Error del servidor' })
  }
})

// ─── GET /api/chats ──────────────────────────────────────────────────────────
// Listar sesiones de chat con sus métricas de tiempo de respuesta (HUC05)
router.get('/', async (req, res) => {
  try {
    const { estado } = req.query

    let query = supabaseAdmin
      .from('chat')
      .select(`
        *,
        simulacion:id_simulacion(id_simulacion, nombre, tipo, parametros),
        participante_chat(
          id_participante_chat,
          profile_id,
          rol_chat,
          fecha_ingreso,
          fecha_salida,
          profiles:profile_id(id, first_name, last_name, email)
        ),
        mensaje(id_mensaje, emisor_rol, fecha_envio, fecha_respuesta, tiempo_respuesta, estado)
      `)
      .order('id_chat', { ascending: false })

    if (estado && estado !== 'all') query = query.eq('estado', estado)

    const { data, error } = await query
    if (error) return res.status(400).json({ error: formatSchemaError(error) })

    const globalConfig = await getChatConfig()
    const chats = (data || []).map((c) => {
      const maxResp = c.tiempo_max_respuesta || globalConfig.tiempo_max_respuesta_chat
      return {
        ...c,
        metricas: calcularMetricasChat(c.mensaje || [], maxResp),
      }
    })

    return res.json({ chats })
  } catch (err) {
    console.error('GET /api/chats:', err)
    return res.status(500).json({ error: 'Error del servidor' })
  }
})

// ─── GET /api/chats/mis-chats/:profileId ─────────────────────────────────────
// HUC07: chats en curso de un usuario (agente o cliente) para atender varios a la vez
router.get('/mis-chats/:profileId', async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('participante_chat')
      .select(`
        chat:id_chat(
          id_chat, estado,
          simulacion:id_simulacion(nombre),
          participante_chat(profile_id, profiles:profile_id(first_name, last_name))
        )
      `)
      .eq('profile_id', req.params.profileId)

    if (error) return res.status(400).json({ error: formatSchemaError(error) })

    const chats = (data || [])
      .map((pc) => pc.chat)
      .filter((c) => c?.estado === 'en_curso')
      .map((c) => {
        const otro = c.participante_chat?.find((p) => p.profile_id !== req.params.profileId)?.profiles
        return {
          id_chat: c.id_chat,
          escenario: c.simulacion?.nombre || `Chat #${c.id_chat}`,
          con: otro ? `${otro.first_name || ''} ${otro.last_name || ''}`.trim() : '',
        }
      })
      .sort((a, b) => a.id_chat - b.id_chat)

    return res.json({ chats })
  } catch (err) {
    console.error('GET /api/chats/mis-chats:', err)
    return res.status(500).json({ error: 'Error del servidor' })
  }
})

// ─── GET /api/chats/:id ──────────────────────────────────────────────────────
// Obtener detalle de un chat, sus mensajes y métricas de respuesta (HUC05, HUC06)
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params

    const { data: chat, error } = await supabaseAdmin
      .from('chat')
      .select(`
        *,
        simulacion:id_simulacion(id_simulacion, nombre, descripcion, tipo, modalidad, parametros),
        participante_chat(
          id_participante_chat,
          profile_id,
          rol_chat,
          fecha_ingreso,
          fecha_salida,
          profiles:profile_id(id, first_name, last_name, email, role)
        )
      `)
      .eq('id_chat', id)
      .single()

    if (error || !chat) {
      return res.status(404).json({ error: error ? formatSchemaError(error) : 'Chat no encontrado' })
    }

    const { data: mensajes, error: errMsgs } = await supabaseAdmin
      .from('mensaje')
      .select(`
        *,
        profiles:profile_id(id, first_name, last_name, role)
      `)
      .eq('id_chat', id)
      .order('fecha_envio', { ascending: true })
      .order('id_mensaje', { ascending: true })

    if (errMsgs) return res.status(400).json({ error: formatSchemaError(errMsgs) })

    const globalConfig = await getChatConfig()
    const tiempoMax =
      chat.tiempo_max_respuesta ||
      Number(chat.simulacion?.parametros?.tiempo_max_respuesta) ||
      globalConfig.tiempo_max_respuesta_chat

    const metricas = calcularMetricasChat(mensajes || [], tiempoMax)

    return res.json({
      chat,
      mensajes: mensajes || [],
      metricas,
      config_global: globalConfig,
    })
  } catch (err) {
    console.error('GET /api/chats/:id:', err)
    return res.status(500).json({ error: 'Error del servidor' })
  }
})

// ─── POST /api/chats/iniciar ─────────────────────────────────────────────────
// Iniciar una simulación de chat (por admin o por participante asignado)
router.post('/iniciar', async (req, res) => {
  try {
    const { profile_id, id_simulacion, iniciada_por, tiempo_max_respuesta } = req.body

    if (!profile_id || !id_simulacion) {
      return res.status(400).json({ error: 'profile_id e id_simulacion son obligatorios.' })
    }

    // Si ya tiene un chat en curso para esta misma simulación, devolverlo para reanudar
    const { data: existentes, error: errExist } = await supabaseAdmin
      .from('participante_chat')
      .select('id_chat, chat:id_chat(id_chat, id_simulacion, estado)')
      .eq('profile_id', profile_id)
      .not('profile_id', 'is', null)

    if (errExist) {
      return res.status(400).json({ error: formatSchemaError(errExist) })
    }

    const chatMismoEscenario = (existentes || []).find(
      (pc) => pc.chat?.estado === 'en_curso' && Number(pc.chat?.id_simulacion) === Number(id_simulacion)
    )
    if (chatMismoEscenario) {
      return res.status(409).json({
        error: 'Ya existe un chat en curso para este escenario.',
        id_chat_activo: chatMismoEscenario.chat.id_chat,
      })
    }

    // Obtener escenario y configuración global
    const [{ data: sim, error: simErr }, globalConfig] = await Promise.all([
      supabaseAdmin
        .from('simulacion')
        .select('id_simulacion, nombre, descripcion, tipo, estado, parametros')
        .eq('id_simulacion', id_simulacion)
        .single(),
      getChatConfig(),
    ])

    if (simErr || !sim) {
      return res.status(404).json({ error: 'Escenario de simulación no encontrado.' })
    }

    const maxParam = Number(sim.parametros?.tiempo_max_respuesta)
    const maxBody = Number(tiempo_max_respuesta)
    const tiempoMaxFinal =
      Number.isFinite(maxBody) && maxBody >= 10
        ? Math.round(maxBody)
        : Number.isFinite(maxParam) && maxParam >= 10
          ? Math.round(maxParam)
          : globalConfig.tiempo_max_respuesta_chat

    const ahoraIso = new Date().toISOString()

    // 1. Crear registro en tabla existente `chat`
    const { data: chat, error: errChat } = await supabaseAdmin
      .from('chat')
      .insert({
        id_simulacion: Number(id_simulacion),
        fecha_inicio: ahoraIso,
        estado: 'en_curso',
        tiempo_max_respuesta: tiempoMaxFinal,
      })
      .select()
      .single()

    if (errChat) return res.status(400).json({ error: errChat.message })

    // 2. Registrar participante(s) en `participante_chat`
    const participantesRows = [
      {
        id_chat: chat.id_chat,
        profile_id,
        rol_chat: 'agente',
        fecha_ingreso: ahoraIso,
      },
    ]

    if (iniciada_por && iniciada_por !== profile_id) {
      participantesRows.push({
        id_chat: chat.id_chat,
        profile_id: iniciada_por,
        rol_chat: 'cliente',
        fecha_ingreso: ahoraIso,
      })
    }

    const { error: errPart } = await supabaseAdmin
      .from('participante_chat')
      .insert(participantesRows)

    if (errPart) {
      await supabaseAdmin.from('chat').delete().eq('id_chat', chat.id_chat)
      return res.status(400).json({ error: formatSchemaError(errPart) })
    }

    // 3. Si el escenario tiene mensaje inicial del cliente, insertarlo como primer mensaje pendiente (HUC05)
    const mensajeInicial = sim.parametros?.mensaje_inicial?.trim()
    if (mensajeInicial) {
      const { error: errMsgIni } = await supabaseAdmin
        .from('mensaje')
        .insert({
          id_chat: chat.id_chat,
          profile_id: iniciada_por && iniciada_por !== profile_id ? iniciada_por : null,
          emisor_rol: 'cliente',
          contenido: mensajeInicial,
          fecha_envio: ahoraIso,
          estado: 'pendiente',
        })
      if (errMsgIni) {
        console.warn('No se pudo insertar el mensaje inicial:', errMsgIni.message)
      }
    }

    // 4. Notificar por Socket.io al participante si la inició el admin
    const io = req.app.get('io')
    if (io && iniciada_por !== profile_id) {
      io.to(profile_id).emit('chat:entrante', {
        id_chat: chat.id_chat,
        simulacion: sim,
        tiempo_max_respuesta: tiempoMaxFinal,
      })
    }

    return res.status(201).json({
      message: 'Sesión de chat iniciada exitosamente',
      chat: { ...chat, simulacion: sim },
    })
  } catch (err) {
    console.error('POST /api/chats/iniciar:', err)
    return res.status(500).json({ error: 'Error del servidor' })
  }
})

// ─── POST /api/chats/:id/mensajes ────────────────────────────────────────────
// Enviar mensaje y calcular tiempo_respuesta (HUC05)
router.post('/:id/mensajes', async (req, res) => {
  try {
    const { id } = req.params
    const { profile_id, emisor_rol, contenido, adjunto } = req.body
    const texto = String(contenido || '').trim()

    if (!texto && !adjunto) {
      return res.status(400).json({ error: 'El mensaje no puede estar vacío.' })
    }

    // HUC08: validar adjunto (imágenes o PDF, máximo 5 MB)
    let bufferAdjunto = null
    if (adjunto) {
      if (!TIPOS_ADJUNTO[adjunto.tipo] || !adjunto.base64) {
        return res.status(400).json({ error: 'Solo se permiten imágenes (PNG, JPG, GIF, WEBP) o PDF.' })
      }
      bufferAdjunto = base64ABuffer(adjunto.base64)
      if (bufferAdjunto.length > MAX_ADJUNTO) {
        return res.status(400).json({ error: 'El archivo supera el límite de 5 MB.' })
      }
    }

    if (!['cliente', 'agente'].includes(emisor_rol)) {
      return res.status(400).json({ error: 'emisor_rol debe ser "cliente" o "agente".' })
    }

    const { data: chat, error: chatErr } = await supabaseAdmin
      .from('chat')
      .select('id_chat, estado, tiempo_max_respuesta, id_simulacion')
      .eq('id_chat', id)
      .single()

    if (chatErr || !chat) {
      return res.status(404).json({ error: 'Chat no encontrado.' })
    }

    if (chat.estado !== 'en_curso') {
      return res.status(409).json({ error: `El chat ya está ${chat.estado} y no admite más mensajes.` })
    }

    // Subir el adjunto antes de tocar la base; si algo falla después, se borra
    let adjuntoUrl = null
    if (bufferAdjunto) {
      adjuntoUrl = await subirArchivo('adjuntos', `chat_${Number(id)}`, TIPOS_ADJUNTO[adjunto.tipo], bufferAdjunto, adjunto.tipo)
    }
    const fallar = async (status, mensaje) => {
      if (adjuntoUrl) await borrarArchivo('adjuntos', adjuntoUrl)
      return res.status(status).json({ error: mensaje })
    }

    const globalConfig = await getChatConfig()
    const tiempoMax = chat.tiempo_max_respuesta || globalConfig.tiempo_max_respuesta_chat
    const ahora = new Date()
    const ahoraIso = ahora.toISOString()

    let tiempoRespuestaCalculado = null
    let estadoMensajeNuevo = emisor_rol === 'cliente' ? 'pendiente' : 'enviado'
    let mensajesActualizados = []

    // HUC05: Si responde el agente, medir tiempo desde el primer mensaje pendiente del cliente
    if (emisor_rol === 'agente') {
      const { data: pendientes, error: errPend } = await supabaseAdmin
        .from('mensaje')
        .select('id_mensaje, fecha_envio, estado')
        .eq('id_chat', id)
        .eq('emisor_rol', 'cliente')
        .is('fecha_respuesta', null)
        .order('fecha_envio', { ascending: true })

      if (errPend) return fallar(400, formatSchemaError(errPend))

      if (pendientes && pendientes.length > 0) {
        const primerMs = parseUtcMs(pendientes[0].fecha_envio)
        tiempoRespuestaCalculado = Number.isFinite(primerMs)
          ? Math.max(0, Math.round((ahora.getTime() - primerMs) / 1000))
          : 0

        const excedido = tiempoRespuestaCalculado > tiempoMax
        const estadoResuelto = excedido ? 'fuera_de_tiempo' : 'respondido'
        estadoMensajeNuevo = estadoResuelto

        const idsPendientes = pendientes.map((p) => p.id_mensaje)
        const { data: updatedClientMsgs, error: errUpd } = await supabaseAdmin
          .from('mensaje')
          .update({
            fecha_respuesta: ahoraIso,
            tiempo_respuesta: tiempoRespuestaCalculado,
            estado: estadoResuelto,
          })
          .in('id_mensaje', idsPendientes)
          .select()

        if (errUpd) return fallar(400, errUpd.message)
        mensajesActualizados = updatedClientMsgs || []
      }
    }

    const { data: nuevoMensaje, error: errIns } = await supabaseAdmin
      .from('mensaje')
      .insert({
        id_chat: Number(id),
        profile_id: profile_id || null,
        emisor_rol,
        contenido: texto,
        adjunto_url: adjuntoUrl,
        adjunto_nombre: adjuntoUrl ? String(adjunto.nombre || 'archivo').slice(0, 200) : null,
        adjunto_tipo: adjuntoUrl ? adjunto.tipo : null,
        fecha_envio: ahoraIso,
        fecha_respuesta: emisor_rol === 'agente' ? ahoraIso : null,
        tiempo_respuesta: tiempoRespuestaCalculado,
        estado: estadoMensajeNuevo,
      })
      .select(`
        *,
        profiles:profile_id(id, first_name, last_name, role)
      `)
      .single()

    if (errIns) return fallar(400, formatSchemaError(errIns))

    // Recalcular métricas del chat
    const { data: todosMensajes } = await supabaseAdmin
      .from('mensaje')
      .select('id_mensaje, emisor_rol, fecha_envio, fecha_respuesta, tiempo_respuesta, estado')
      .eq('id_chat', id)
      .order('fecha_envio', { ascending: true })

    const metricas = calcularMetricasChat(todosMensajes || [], tiempoMax)

    const io = req.app.get('io')
    io?.to(`chat_${id}`).emit('chat:mensaje', {
      id_chat: Number(id),
      mensaje: nuevoMensaje,
      mensajes_actualizados: mensajesActualizados,
      metricas,
    })

    return res.status(201).json({
      mensaje: nuevoMensaje,
      mensajes_actualizados: mensajesActualizados,
      metricas,
    })
  } catch (err) {
    console.error('POST /api/chats/:id/mensajes:', err)
    return res.status(500).json({ error: 'Error del servidor' })
  }
})

// ─── POST /api/chats/:id/tiempo-excedido ─────────────────────────────────────
// HUC06: Registrar vencimiento del tiempo máximo de espera y aplicar acción configurada
router.post('/:id/tiempo-excedido', async (req, res) => {
  try {
    const { id } = req.params

    const { data: chat, error: chatErr } = await supabaseAdmin
      .from('chat')
      .select(`
        id_chat,
        estado,
        tiempo_max_respuesta,
        simulacion:id_simulacion(parametros),
        participante_chat(profile_id)
      `)
      .eq('id_chat', id)
      .single()

    if (chatErr || !chat) {
      return res.status(404).json({ error: 'Chat no encontrado.' })
    }

    if (chat.estado !== 'en_curso') {
      return res.json({ already_closed: true, estado: chat.estado })
    }

    const globalConfig = await getChatConfig()
    const tiempoMax = chat.tiempo_max_respuesta || globalConfig.tiempo_max_respuesta_chat
    const accion =
      chat.simulacion?.parametros?.accion_tiempo_excedido || globalConfig.accion_tiempo_espera_chat

    const { data: pendientes } = await supabaseAdmin
      .from('mensaje')
      .select('id_mensaje, fecha_envio, estado')
      .eq('id_chat', id)
      .eq('emisor_rol', 'cliente')
      .is('fecha_respuesta', null)
      .order('fecha_envio', { ascending: true })

    if (!pendientes || pendientes.length === 0) {
      return res.json({ excedido: false, message: 'No hay mensajes pendientes de respuesta.' })
    }

    const ahora = new Date()
    const ahoraIso = ahora.toISOString()
    const primerMs = parseUtcMs(pendientes[0].fecha_envio)
    const transcurrido = Number.isFinite(primerMs)
      ? Math.round((ahora.getTime() - primerMs) / 1000)
      : 0

    // Evitar disparo prematuro si alguien llamó antes de cumplirse el límite
    if (transcurrido < tiempoMax - 1) {
      return res.json({
        excedido: false,
        transcurrido,
        tiempo_max_respuesta: tiempoMax,
      })
    }

    const idsPendientes = pendientes
      .filter((p) => p.estado !== 'fuera_de_tiempo')
      .map((p) => p.id_mensaje)

    let mensajesActualizados = []
    if (idsPendientes.length > 0) {
      const { data: upd } = await supabaseAdmin
        .from('mensaje')
        .update({ estado: 'fuera_de_tiempo' })
        .in('id_mensaje', idsPendientes)
        .select()
      mensajesActualizados = upd || []
    }

    let mensajeSistema = null
    let estadoFinal = chat.estado

    if (accion === 'cerrar_chat') {
      estadoFinal = 'expirado'
      await supabaseAdmin
        .from('chat')
        .update({ estado: 'expirado', fecha_fin: ahoraIso })
        .eq('id_chat', id)

      await supabaseAdmin
        .from('participante_chat')
        .update({ fecha_salida: ahoraIso })
        .eq('id_chat', id)

      const { data: sysMsg } = await supabaseAdmin
        .from('mensaje')
        .insert({
          id_chat: Number(id),
          profile_id: null,
          emisor_rol: 'sistema',
          contenido: `El chat se cerró automáticamente porque se excedió el tiempo máximo de espera (${tiempoMax} s).`,
          fecha_envio: ahoraIso,
          estado: 'fuera_de_tiempo',
        })
        .select()
        .single()

      mensajeSistema = sysMsg
    }

    const { data: todosMensajes } = await supabaseAdmin
      .from('mensaje')
      .select('id_mensaje, emisor_rol, fecha_envio, fecha_respuesta, tiempo_respuesta, estado')
      .eq('id_chat', id)
      .order('fecha_envio', { ascending: true })

    const metricas = calcularMetricasChat(todosMensajes || [], tiempoMax)

    const io = req.app.get('io')
    io?.to(`chat_${id}`).emit('chat:tiempo_excedido', {
      id_chat: Number(id),
      accion,
      tiempo_max_respuesta: tiempoMax,
      estado_chat: estadoFinal,
      mensajes_actualizados: mensajesActualizados,
      mensaje_sistema: mensajeSistema,
      metricas,
    })

    if (accion === 'cerrar_chat') {
      io?.to(`chat_${id}`).emit('chat:estado', { id_chat: Number(id), estado: 'expirado' })
      chat.participante_chat?.forEach((pc) => {
        if (pc.profile_id) {
          io?.to(pc.profile_id).emit('chat:estado', { id_chat: Number(id), estado: 'expirado' })
        }
      })
    }

    return res.json({
      excedido: true,
      accion,
      estado_chat: estadoFinal,
      mensajes_actualizados: mensajesActualizados,
      mensaje_sistema: mensajeSistema,
      metricas,
    })
  } catch (err) {
    console.error('POST /api/chats/:id/tiempo-excedido:', err)
    return res.status(500).json({ error: 'Error del servidor' })
  }
})

// ─── PATCH /api/chats/:id/status ─────────────────────────────────────────────
// Cambiar estado del chat (finalizar / cancelar / expirar)
router.patch('/:id/status', async (req, res) => {
  try {
    const { id } = req.params
    const { estado } = req.body

    const estadosValidos = ['en_curso', 'finalizada', 'expirado', 'cancelada']
    if (!estadosValidos.includes(estado)) {
      return res.status(400).json({ error: `Estado inválido. Use: ${estadosValidos.join(', ')}` })
    }

    const payload = { estado }
    const ahoraIso = new Date().toISOString()
    if (estado !== 'en_curso') {
      payload.fecha_fin = ahoraIso
    }

    const { data, error } = await supabaseAdmin
      .from('chat')
      .update(payload)
      .eq('id_chat', id)
      .select(`
        *,
        participante_chat(profile_id)
      `)
      .single()

    if (error) return res.status(400).json({ error: error.message })

    if (estado !== 'en_curso') {
      await supabaseAdmin
        .from('participante_chat')
        .update({ fecha_salida: ahoraIso })
        .eq('id_chat', id)
    }

    const io = req.app.get('io')
    io?.to(`chat_${id}`).emit('chat:estado', { id_chat: data.id_chat, estado: data.estado })
    data.participante_chat?.forEach((pc) => {
      if (pc.profile_id) {
        io?.to(pc.profile_id).emit('chat:estado', { id_chat: data.id_chat, estado: data.estado })
      }
    })

    return res.json({ message: `Chat ${estado} exitosamente`, chat: data })
  } catch (err) {
    console.error('PATCH /api/chats/:id/status:', err)
    return res.status(500).json({ error: 'Error del servidor' })
  }
})

// ─── POST /api/chats/liberar-todos ───────────────────────────────────────────
// Admin: finalizar todos los chats en curso
router.post('/liberar-todos', async (_req, res) => {
  try {
    const ahoraIso = new Date().toISOString()
    const { data, error } = await supabaseAdmin
      .from('chat')
      .update({ estado: 'finalizada', fecha_fin: ahoraIso })
      .eq('estado', 'en_curso')
      .select('id_chat')

    if (error) return res.status(400).json({ error: error.message })

    const ids = (data || []).map((c) => c.id_chat)
    if (ids.length > 0) {
      await supabaseAdmin
        .from('participante_chat')
        .update({ fecha_salida: ahoraIso })
        .in('id_chat', ids)
    }

    return res.json({
      message: `${ids.length} chat(s) finalizado(s) exitosamente`,
      liberados: ids,
    })
  } catch (err) {
    console.error('POST /api/chats/liberar-todos:', err)
    return res.status(500).json({ error: 'Error del servidor' })
  }
})

export default router
