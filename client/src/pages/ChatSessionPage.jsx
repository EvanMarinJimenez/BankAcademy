import { useState, useEffect, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { io } from 'socket.io-client'
import { useAuth } from '../context/AuthContext'
import ConfirmModal from '../components/ConfirmModal'
import MisChatsTabs from '../components/MisChatsTabs'
import {
  Landmark, Send, Clock, AlertTriangle, CheckCircle2,
  LogOut, Info, MessageCircle, ShieldAlert, Timer, ArrowLeft,
  Paperclip, X, FileText
} from 'lucide-react'
import '../styles/chat-usuario.css'

function parseUtcMs(ts) {
  if (!ts) return NaN
  const str = String(ts).trim()
  const hasTz = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(str)
  return Date.parse(hasTz ? str : `${str}Z`)
}

function formatMMSS(totalSec) {
  const safe = Math.max(0, Math.floor(Number(totalSec) || 0))
  const m = String(Math.floor(safe / 60)).padStart(2, '0')
  const s = String(safe % 60).padStart(2, '0')
  return `${m}:${s}`
}

function formatHora(ts) {
  const ms = parseUtcMs(ts)
  if (!Number.isFinite(ms)) return ''
  return new Date(ms).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })
}

const DEFAULT_QUICK_REPLIES = [
  'Buenas tardes, con gusto te ayudo. ¿Me confirmas tu número de identificación?',
  'Permíteme un momento mientras verifico la información en el sistema.',
  '¿Hay algo más en lo que pueda asistirte el día de hoy?',
  'Gracias por comunicarte con SimuBank. ¡Que tengas excelente día!',
]

// HUC08: adjuntos permitidos (el servidor valida lo mismo)
const TIPOS_ADJUNTO = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']
const MAX_ADJUNTO = 5 * 1024 * 1024

const leerBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result)
  reader.onerror = reject
  reader.readAsDataURL(file)
})

// HUC07: la página se vuelve a montar al cambiar de chat (key={id});
// los contadores de mensajes nuevos viven aquí para no perderse.
export default function ChatSessionPage() {
  const { id } = useParams()
  const { profile } = useAuth()
  const [nuevos, setNuevos] = useState({})
  return (
    <ChatSession
      key={id}
      id={id}
      tabs={<MisChatsTabs profileId={profile?.id} idActual={id} nuevos={nuevos} setNuevos={setNuevos} />}
    />
  )
}

const CHECKLIST_ITEMS = [
  'Saludar y verificar identidad del cliente',
  'Atender y resolver la consulta principal',
  'Responder dentro del tiempo máximo de espera',
  'Cerrar conversación con cordialidad',
]

function ChatSession({ id, tabs }) {
  const navigate = useNavigate()
  const { profile } = useAuth()

  const esAdmin = profile?.role === 'admin'
  const miRolChat = esAdmin ? 'cliente' : 'agente'

  const [chat, setChat] = useState(null)
  const [mensajes, setMensajes] = useState([])
  const [metricas, setMetricas] = useState(null)
  const [configGlobal, setConfigGlobal] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [inputMsg, setInputMsg] = useState('')
  const [sending, setSending] = useState(false)
  const [alertaTiempo, setAlertaTiempo] = useState(null) // { tipo: 'warning' | 'danger', texto }
  const [esperaActualSeg, setEsperaActualSeg] = useState(0)
  const [duracionChatSeg, setDuracionChatSeg] = useState(0)
  const [checklist, setChecklist] = useState({})
  const [confirmEnd, setConfirmEnd] = useState(false)
  const [finalizando, setFinalizando] = useState(false)
  const [adjunto, setAdjunto] = useState(null) // File seleccionado (HUC08)
  const [otroEscribiendo, setOtroEscribiendo] = useState(false) // HUC09
  const escribiendoTimerRef = useRef(null)
  const ultimoAvisoRef = useRef(0)
  const fileInputRef = useRef(null)

  const threadRef = useRef(null)
  const socketRef = useRef(null)
  const excedidoNotificadoRef = useRef(null)

  useEffect(() => {
    let activo = true
    fetch(`/api/chats/${id}`)
      .then(async (res) => {
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || 'No se pudo cargar el chat')
        if (!activo) return
        setChat(data.chat)
        setMensajes(data.mensajes || [])
        setMetricas(data.metricas || null)
        setConfigGlobal(data.config_global || null)
      })
      .catch((err) => {
        if (activo) setError(err.message)
      })
      .finally(() => {
        if (activo) setLoading(false)
      })
    return () => {
      activo = false
    }
  }, [id])

  // Auto-scroll al final del hilo de chat
  useEffect(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight
    }
  }, [mensajes.length])

  // Socket.io en tiempo real (HUC05, HUC06)
  useEffect(() => {
    if (!id) return
    const socket = io({ transports: ['websocket'] })
    socketRef.current = socket

    socket.on('connect', () => {
      socket.emit('join_chat', id)
      if (profile?.id) socket.emit('join', profile.id)
    })

    // HUC09: la otra persona está escribiendo; se oculta tras 3 s sin avisos
    socket.on('chat:escribiendo', () => {
      setOtroEscribiendo(true)
      clearTimeout(escribiendoTimerRef.current)
      escribiendoTimerRef.current = setTimeout(() => setOtroEscribiendo(false), 3000)
    })

    socket.on('chat:mensaje', ({ mensaje, mensajes_actualizados, metricas: nuevasMetricas }) => {
      if (mensaje?.emisor_rol !== miRolChat) setOtroEscribiendo(false)
      setMensajes((prev) => {
        const updatedMap = new Map((mensajes_actualizados || []).map((m) => [m.id_mensaje, m]))
        const merged = prev.map((m) => (updatedMap.has(m.id_mensaje) ? { ...m, ...updatedMap.get(m.id_mensaje) } : m))
        if (mensaje && !merged.some((m) => m.id_mensaje === mensaje.id_mensaje)) {
          merged.push(mensaje)
        }
        return merged
      })
      if (nuevasMetricas) setMetricas(nuevasMetricas)
    })

    socket.on('chat:tiempo_excedido', ({ accion, tiempo_max_respuesta, estado_chat, mensajes_actualizados, mensaje_sistema, metricas: nuevasMetricas }) => {
      setMensajes((prev) => {
        const updatedMap = new Map((mensajes_actualizados || []).map((m) => [m.id_mensaje, m]))
        const merged = prev.map((m) => (updatedMap.has(m.id_mensaje) ? { ...m, ...updatedMap.get(m.id_mensaje) } : m))
        if (mensaje_sistema && !merged.some((m) => m.id_mensaje === mensaje_sistema.id_mensaje)) {
          merged.push(mensaje_sistema)
        }
        return merged
      })
      if (nuevasMetricas) setMetricas(nuevasMetricas)
      if (estado_chat) {
        setChat((prev) => (prev ? { ...prev, estado: estado_chat } : prev))
      }
      setAlertaTiempo({
        tipo: 'danger',
        texto:
          accion === 'cerrar_chat'
            ? `Tiempo máximo de espera excedido (${tiempo_max_respuesta} s). El chat se cerró automáticamente.`
            : `Tiempo máximo de espera excedido (${tiempo_max_respuesta} s). El mensaje quedó marcado fuera de tiempo.`,
      })
    })

    socket.on('chat:estado', ({ estado }) => {
      setChat((prev) => (prev ? { ...prev, estado } : prev))
    })

    return () => {
      socket.disconnect()
      clearTimeout(escribiendoTimerRef.current)
    }
  }, [id, profile?.id, miRolChat])

  // Cronómetro en vivo de duración del chat y de espera de respuesta (HUC05 / HUC06)
  const primerPendiente = metricas?.primer_pendiente || null
  const tiempoMaxRespuesta =
    chat?.tiempo_max_respuesta ||
    metricas?.tiempo_max_respuesta ||
    configGlobal?.tiempo_max_respuesta_chat ||
    300
  const alertaPct =
    Number(chat?.simulacion?.parametros?.alerta_preventiva_porcentaje) ||
    Number(configGlobal?.alerta_preventiva_porcentaje_chat) ||
    75

  useEffect(() => {
    if (!chat) return undefined

    const tick = () => {
      const ahoraMs = Date.now()
      const inicioMs = parseUtcMs(chat.fecha_inicio)
      const finMs = chat.fecha_fin ? parseUtcMs(chat.fecha_fin) : ahoraMs
      if (Number.isFinite(inicioMs)) {
        setDuracionChatSeg(Math.max(0, Math.round((finMs - inicioMs) / 1000)))
      }

      if (chat.estado === 'en_curso' && primerPendiente?.fecha_envio) {
        const pendMs = parseUtcMs(primerPendiente.fecha_envio)
        const espera = Number.isFinite(pendMs) ? Math.max(0, Math.round((ahoraMs - pendMs) / 1000)) : 0
        setEsperaActualSeg(espera)

        const umbralPreventivo = Math.round((tiempoMaxRespuesta * alertaPct) / 100)
        if (espera >= tiempoMaxRespuesta) {
          setAlertaTiempo((prev) =>
            prev?.tipo === 'danger'
              ? prev
              : {
                  tipo: 'danger',
                  texto: `Tiempo máximo de espera (${tiempoMaxRespuesta} s) superado.`,
                }
          )
          // Notificar una única vez al backend por este mensaje pendiente
          if (excedidoNotificadoRef.current !== primerPendiente.id_mensaje) {
            excedidoNotificadoRef.current = primerPendiente.id_mensaje
            fetch(`/api/chats/${id}/tiempo-excedido`, { method: 'POST' }).catch(() => {})
          }
        } else if (espera >= umbralPreventivo) {
          const restantes = Math.max(0, tiempoMaxRespuesta - espera)
          setAlertaTiempo({
            tipo: 'warning',
            texto: `Quedan ${restantes} s antes de alcanzar el tiempo máximo de espera.`,
          })
        } else {
          setAlertaTiempo(null)
        }
      } else {
        setEsperaActualSeg(0)
        if (chat.estado === 'en_curso') setAlertaTiempo(null)
      }
    }

    tick()
    if (chat.estado !== 'en_curso') return undefined
    const interval = setInterval(tick, 1000)
    return () => clearInterval(interval)
  }, [chat, primerPendiente, tiempoMaxRespuesta, alertaPct, id])

  const handleEnviarMensaje = async (e) => {
    e?.preventDefault()
    if ((!inputMsg.trim() && !adjunto) || sending || chat?.estado !== 'en_curso') return

    setSending(true)
    const texto = inputMsg.trim()
    const archivo = adjunto
    setInputMsg('')
    setAdjunto(null)
    try {
      const res = await fetch(`/api/chats/${id}/mensajes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile_id: profile?.id,
          emisor_rol: miRolChat,
          contenido: texto,
          adjunto: archivo
            ? { nombre: archivo.name, tipo: archivo.type, base64: await leerBase64(archivo) }
            : undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Error al enviar el mensaje')

      // Actualizar inmediatamente por si el socket tarda un frame
      setMensajes((prev) => {
        const updatedMap = new Map((data.mensajes_actualizados || []).map((m) => [m.id_mensaje, m]))
        const merged = prev.map((m) => (updatedMap.has(m.id_mensaje) ? { ...m, ...updatedMap.get(m.id_mensaje) } : m))
        if (data.mensaje && !merged.some((m) => m.id_mensaje === data.mensaje.id_mensaje)) {
          merged.push(data.mensaje)
        }
        return merged
      })
      if (data.metricas) setMetricas(data.metricas)
    } catch (err) {
      setInputMsg(texto)
      setAdjunto(archivo)
      setError(err.message)
    } finally {
      setSending(false)
    }
  }

  // HUC09: avisar al otro lado que estoy escribiendo (como mucho cada 1.5 s)
  const handleEscribir = (valor) => {
    setInputMsg(valor)
    const ahora = Date.now()
    if (valor && ahora - ultimoAvisoRef.current > 1500) {
      ultimoAvisoRef.current = ahora
      socketRef.current?.emit('chat:escribiendo', { id_chat: id, rol: miRolChat })
    }
  }

  // HUC08: validar el archivo elegido
  const handleElegirArchivo = (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!TIPOS_ADJUNTO.includes(file.type)) return setError('Solo se permiten imágenes (PNG, JPG, GIF, WEBP) o PDF.')
    if (file.size > MAX_ADJUNTO) return setError('El archivo supera el límite de 5 MB.')
    setError('')
    setAdjunto(file)
  }

  const handleFinalizarChat = async () => {
    setFinalizando(true)
    try {
      const res = await fetch(`/api/chats/${id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ estado: 'finalizada' }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'No se pudo finalizar el chat')
      setChat((prev) => (prev ? { ...prev, estado: 'finalizada', fecha_fin: data.chat?.fecha_fin } : prev))
      setConfirmEnd(false)
    } catch (err) {
      setError(err.message)
    } finally {
      setFinalizando(false)
    }
  }

  const rutaSalida = esAdmin ? '/admin/chats' : '/home'

  if (loading) {
    return (
      <div className="loading-screen">
        <div className="loading-spinner"></div>
        <p>Cargando sesión de chat...</p>
      </div>
    )
  }

  if (error && !chat) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#F8FAFC', padding: '1.5rem' }}>
        <div style={{ backgroundColor: '#FFFFFF', padding: '2rem', borderRadius: '14px', border: '1px solid #E2E8F0', maxWidth: '440px', textAlign: 'center' }}>
          <AlertTriangle size={36} color="#DC2626" style={{ margin: '0 auto 0.75rem' }} />
          <h2 style={{ fontSize: '1.15rem', marginBottom: '0.5rem', color: '#1E293B' }}>No se pudo abrir el chat</h2>
          <p style={{ fontSize: '0.875rem', color: '#64748B', marginBottom: '1.25rem' }}>{error}</p>
          <button
            type="button"
            onClick={() => navigate(rutaSalida)}
            style={{
              padding: '0.6rem 1.25rem', borderRadius: '8px', backgroundColor: '#1E3A8A',
              color: '#FFFFFF', border: 'none', fontWeight: 600, cursor: 'pointer',
            }}
          >
            Volver
          </button>
        </div>
      </div>
    )
  }

  const sim = chat?.simulacion || {}
  const params = sim.parametros || {}
  const agentePart = chat?.participante_chat?.find((p) => p.rol_chat !== 'cliente')?.profiles
  const nombreCliente = params.cliente_nombre || 'Cliente SimuBank'
  const inicialesCliente = nombreCliente
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('') || 'CL'

  const quickReplies =
    Array.isArray(params.respuestas_rapidas) && params.respuestas_rapidas.length > 0
      ? params.respuestas_rapidas
      : DEFAULT_QUICK_REPLIES

  const porcentajeUso = primerPendiente
    ? Math.min(100, Math.round((esperaActualSeg / tiempoMaxRespuesta) * 100))
    : 0
  const barraColor =
    esperaActualSeg >= tiempoMaxRespuesta
      ? '#EF4444'
      : esperaActualSeg >= Math.round((tiempoMaxRespuesta * alertaPct) / 100)
        ? '#F59E0B'
        : '#22C55E'

  const estaCerrado = chat?.estado !== 'en_curso'

  return (
    <div className="chat-session-page">
      <header className="session-bar">
        <button
          type="button"
          onClick={() => navigate(rutaSalida)}
          className="session-bar__exit"
          title="Volver"
          aria-label="Salir de la vista"
        >
          <ArrowLeft size={18} />
        </button>

        <div className="session-bar__center">
          <span className="session-tag session-tag--chat">
            {!estaCerrado && <span className="session-tag__dot"></span>}
            {estaCerrado
              ? `Chat ${chat?.estado === 'expirado' ? 'expirado' : chat?.estado || 'finalizado'}`
              : `Simulación en curso · Chat (${esAdmin ? 'Modo Cliente' : 'Modo Agente'})`}
          </span>
          <span className="session-timer" title="Duración de la sesión">
            {formatMMSS(duracionChatSeg)}
          </span>
        </div>

        <div className="session-bar__right">
          <span className="brand-mark">
            <Landmark size={18} />
            SimuBank
          </span>
        </div>
      </header>

      <main className="session-main">
        {/* Panel izquierdo: contexto del escenario y participante */}
        <aside className="panel client-panel">
          <div className="client-panel__head">
            <div className="client-avatar">{inicialesCliente}</div>
            <h2>{nombreCliente}</h2>
            <p className="client-meta">{sim.nombre || `Chat #${chat?.id_chat}`}</p>
            <span className="priority-tag priority-tag--normal">
              {params.categoria || 'Atención escrita'}
            </span>
          </div>

          <div className="client-info-list">
            <div className="client-info-item">
              <span className="client-info-item__label">
                <MessageCircle size={13} /> Agente asignado
              </span>
              <span className="client-info-item__value">
                {agentePart ? `${agentePart.first_name} ${agentePart.last_name}` : 'Participante'}
              </span>
            </div>

            <div className="client-info-item">
              <span className="client-info-item__label">
                <Timer size={13} /> Tiempo máx. espera
              </span>
              <span className="client-info-item__value">{tiempoMaxRespuesta} segundos</span>
            </div>

            <div className="client-info-item">
              <span className="client-info-item__label">
                <Clock size={13} /> Dificultad / Tono
              </span>
              <span className="client-info-item__value" style={{ textTransform: 'capitalize' }}>
                {params.dificultad || 'media'} · {params.tono_cliente || 'normal'}
              </span>
            </div>

            <div className="client-info-item">
              <span className="client-info-item__label">
                <ShieldAlert size={13} /> Política por límite
              </span>
              <span className="client-info-item__value">
                {params.accion_tiempo_excedido === 'cerrar_chat'
                  ? 'Cierre automático'
                  : 'Alerta y fuera de tiempo'}
              </span>
            </div>
          </div>

          {sim.descripcion && (
            <div className="client-panel__note">
              <Info size={16} />
              <p>{sim.descripcion}</p>
            </div>
          )}
        </aside>

        {/* Centro: hilo de conversación */}
        <section className="chat-stage">
          {tabs}
          {/* Banner de alerta preventiva o tiempo excedido (HUC05 / HUC06) */}
          {alertaTiempo && (
            <div
              role="alert"
              style={{
                display: 'flex', alignItems: 'center', gap: '0.6rem',
                padding: '0.7rem 1.25rem',
                backgroundColor: alertaTiempo.tipo === 'danger' ? '#FEF2F2' : '#FFFBEB',
                borderBottom: `1px solid ${alertaTiempo.tipo === 'danger' ? '#FCA5A5' : '#FCD34D'}`,
                color: alertaTiempo.tipo === 'danger' ? '#B91C1C' : '#92400E',
                fontSize: '0.84rem', fontWeight: 600,
              }}
            >
              <AlertTriangle size={16} />
              <span>{alertaTiempo.texto}</span>
            </div>
          )}

          {error && (
            <div style={{ padding: '0.6rem 1.25rem', backgroundColor: '#FEF2F2', color: '#B91C1C', fontSize: '0.82rem' }}>
              {error}
            </div>
          )}

          <div className="chat-thread" ref={threadRef}>
            <div className="chat-day-divider">
              <span>Chat #{chat?.id_chat} · {sim.nombre || 'Simulación'}</span>
            </div>

            {mensajes.length === 0 && (
              <div style={{ textAlign: 'center', color: '#94A3B8', fontSize: '0.875rem', marginTop: '2rem' }}>
                {esAdmin
                  ? 'Envía el primer mensaje como cliente para iniciar la medición de tiempo de respuesta.'
                  : 'Esperando el mensaje del cliente para iniciar la atención.'}
              </div>
            )}

            {mensajes.map((m) => {
              if (m.emisor_rol === 'sistema') {
                return (
                  <div key={m.id_mensaje} className="chat-day-divider">
                    <span style={{ backgroundColor: '#FEE2E2', color: '#B91C1C' }}>
                      {m.contenido}
                    </span>
                  </div>
                )
              }

              const esCliente = m.emisor_rol === 'cliente'
              const fueraTiempo = m.estado === 'fuera_de_tiempo'

              return (
                <div
                  key={m.id_mensaje}
                  className={`chat-bubble ${esCliente ? 'chat-bubble--client' : 'chat-bubble--agent'}`}
                >
                  {esCliente && <div className="chat-avatar chat-avatar--client">{inicialesCliente}</div>}
                  <div className="chat-bubble__content">
                    {m.adjunto_url && (
                      m.adjunto_tipo?.startsWith('image/') ? (
                        <a href={m.adjunto_url} target="_blank" rel="noreferrer">
                          <img src={m.adjunto_url} alt={m.adjunto_nombre} style={{ maxWidth: '220px', maxHeight: '220px', borderRadius: '8px', display: 'block', marginBottom: m.contenido ? '0.4rem' : 0 }} />
                        </a>
                      ) : (
                        <a href={m.adjunto_url} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', textDecoration: 'underline', marginBottom: m.contenido ? '0.4rem' : 0 }}>
                          <FileText size={15} /> {m.adjunto_nombre}
                        </a>
                      )
                    )}
                    {m.contenido && <p>{m.contenido}</p>}
                    <span className="chat-bubble__time" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <span>{esCliente ? 'Cliente' : 'Agente'} · {formatHora(m.fecha_envio)}</span>
                      {!esCliente && m.tiempo_respuesta !== null && m.tiempo_respuesta !== undefined && (
                        <span
                          style={{
                            padding: '1px 6px',
                            borderRadius: '999px',
                            fontSize: '10px',
                            fontWeight: 700,
                            backgroundColor: fueraTiempo ? '#FEE2E2' : 'rgba(255,255,255,0.2)',
                            color: fueraTiempo ? '#B91C1C' : '#FFFFFF',
                          }}
                        >
                          {fueraTiempo ? `Fuera de tiempo (${m.tiempo_respuesta}s)` : `Resp: ${m.tiempo_respuesta}s`}
                        </span>
                      )}
                      {esCliente && m.fecha_respuesta == null && (
                        <span style={{ color: fueraTiempo ? '#DC2626' : '#D97706', fontWeight: 600 }}>
                          {fueraTiempo ? 'Tiempo excedido' : 'Esperando respuesta...'}
                        </span>
                      )}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>

          {(otroEscribiendo || adjunto) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.35rem 1.25rem', fontSize: '0.78rem', color: '#64748B' }}>
              {otroEscribiendo && (
                <span style={{ fontStyle: 'italic' }}>
                  {esAdmin ? 'El agente' : 'El cliente'} está escribiendo...
                </span>
              )}
              {adjunto && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', backgroundColor: '#EFF6FF', color: '#1E3A8A', padding: '0.2rem 0.6rem', borderRadius: '999px', fontWeight: 600 }}>
                  <Paperclip size={12} /> {adjunto.name}
                  <button type="button" onClick={() => setAdjunto(null)} title="Quitar archivo" style={{ display: 'flex', color: '#1E3A8A' }}>
                    <X size={13} />
                  </button>
                </span>
              )}
            </div>
          )}

          <form className="chat-input-bar" onSubmit={handleEnviarMensaje}>
            <input
              type="file"
              ref={fileInputRef}
              accept={TIPOS_ADJUNTO.join(',')}
              onChange={handleElegirArchivo}
              hidden
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={estaCerrado || sending}
              title="Adjuntar imagen o PDF (máx. 5 MB)"
              style={{ display: 'flex', alignItems: 'center', padding: '0 0.5rem', color: '#64748B', opacity: estaCerrado ? 0.5 : 1 }}
            >
              <Paperclip size={18} />
            </button>
            <input
              type="text"
              className="chat-input"
              value={inputMsg}
              onChange={(e) => handleEscribir(e.target.value)}
              disabled={estaCerrado || sending}
              placeholder={
                estaCerrado
                  ? 'La sesión de chat ha finalizado.'
                  : esAdmin
                    ? 'Escribe como cliente...'
                    : 'Escribe tu respuesta como agente...'
              }
            />
            <button
              type="submit"
              className="chat-send-btn"
              disabled={estaCerrado || sending || (!inputMsg.trim() && !adjunto)}
              title="Enviar mensaje"
              style={{ opacity: estaCerrado || (!inputMsg.trim() && !adjunto) ? 0.5 : 1 }}
            >
              <Send size={17} />
            </button>
          </form>
        </section>

        {/* Panel derecho: control de tiempo de respuesta (HUC05/HUC06) + guía */}
        <aside className="panel guide-panel">
          {/* Control de tiempo de respuesta en vivo */}
          <div
            className="guide-panel__section"
            style={{
              padding: '0.9rem 1rem',
              borderRadius: '10px',
              backgroundColor: '#F8FAFC',
              border: '1px solid #E2E8F0',
            }}
          >
            <h3 style={{ marginBottom: '0.65rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <Timer size={16} color="#1E3A8A" />
              Control de Tiempo (HUC05 / HUC06)
            </h3>

            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', marginBottom: '0.35rem' }}>
              <span style={{ color: '#64748B' }}>
                {primerPendiente ? 'Espera actual' : 'Sin mensaje pendiente'}
              </span>
              <strong style={{ color: barraColor === '#EF4444' ? '#DC2626' : '#1E293B' }}>
                {formatMMSS(esperaActualSeg)} / {formatMMSS(tiempoMaxRespuesta)}
              </strong>
            </div>

            <div style={{ height: '7px', backgroundColor: '#E2E8F0', borderRadius: '999px', overflow: 'hidden', marginBottom: '0.8rem' }}>
              <div
                style={{
                  width: `${porcentajeUso}%`,
                  height: '100%',
                  backgroundColor: barraColor,
                  transition: 'width 0.3s ease, background-color 0.3s ease',
                }}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', fontSize: '0.76rem' }}>
              <div style={{ backgroundColor: '#FFFFFF', padding: '0.5rem', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                <span style={{ color: '#64748B', display: 'block' }}>Prom. respuesta</span>
                <strong style={{ color: '#1E293B', fontSize: '0.9rem' }}>
                  {metricas?.tiempo_respuesta_promedio != null ? `${metricas.tiempo_respuesta_promedio} s` : '—'}
                </strong>
              </div>
              <div style={{ backgroundColor: '#FFFFFF', padding: '0.5rem', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                <span style={{ color: '#64748B', display: 'block' }}>Fuera de tiempo</span>
                <strong style={{ color: (metricas?.fuera_de_tiempo || 0) > 0 ? '#DC2626' : '#059669', fontSize: '0.9rem' }}>
                  {metricas?.fuera_de_tiempo || 0} / {metricas?.total_mensajes_cliente || 0}
                </strong>
              </div>
            </div>
          </div>

          {!esAdmin && (
            <div className="guide-panel__section">
              <h3>Respuestas rápidas</h3>
              <div className="quick-replies">
                {quickReplies.map((texto, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className="quick-reply"
                    disabled={estaCerrado}
                    onClick={() => setInputMsg(texto)}
                  >
                    {texto}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="guide-panel__section">
            <h3>Guion sugerido</h3>
            <ul className="checklist">
              {CHECKLIST_ITEMS.map((item, idx) => {
                const checked = Boolean(checklist[idx])
                return (
                  <li
                    key={idx}
                    onClick={() => setChecklist((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                    style={{ cursor: 'pointer' }}
                  >
                    <span className={`checklist__box ${checked ? 'checked' : ''}`}></span>
                    <span>{item}</span>
                  </li>
                )
              })}
            </ul>
          </div>

          {!estaCerrado ? (
            <button
              type="button"
              className="end-chat-btn"
              onClick={() => setConfirmEnd(true)}
            >
              <LogOut size={16} />
              Finalizar chat
            </button>
          ) : (
            <button
              type="button"
              onClick={() => navigate(rutaSalida)}
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem',
                width: '100%', padding: '12px', borderRadius: '8px', marginTop: 'auto',
                backgroundColor: '#1E3A8A', color: '#FFFFFF', fontWeight: 600, fontSize: '13.5px',
              }}
            >
              <CheckCircle2 size={16} />
              Volver al panel
            </button>
          )}
        </aside>
      </main>

      <ConfirmModal
        isOpen={confirmEnd}
        title="Finalizar sesión de chat"
        message="¿Deseas dar por finalizada esta simulación de chat? Se cerrará la conversación y quedarán guardados los tiempos de respuesta."
        confirmText="Finalizar chat"
        cancelText="Continuar"
        isDanger
        loading={finalizando}
        onConfirm={handleFinalizarChat}
        onCancel={() => setConfirmEnd(false)}
      />
    </div>
  )
}
