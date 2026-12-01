import { useState, useEffect, useRef } from 'react'
import { useAuth } from '../context/AuthContext'
import { useNavigate } from 'react-router-dom'
import ParticipantNavbar from '../components/ParticipantNavbar'
import IncomingCallModal from '../components/IncomingCallModal'
import { io } from 'socket.io-client'
import {
  PhoneCall, MessageSquare, Clock, Star, Phone, MessageCircle, Layers, CheckCircle2
} from 'lucide-react'
import '../styles/home.css'

export default function HomePage() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const [status, setStatus] = useState('available') // 'available' | 'busy' | 'offline'
  const [asignaciones, setAsignaciones] = useState([])
  const [loadingQueue, setLoadingQueue] = useState(true)
  const [llamadaEntrante, setLlamadaEntrante] = useState(null) // { id_llamada, simulacion }
  const [chatEntrante, setChatEntrante] = useState(null) // { id_chat, simulacion, tiempo_max_respuesta }
  const socketRef = useRef(null)

  // ─── Conexión Socket.io ───────────────────────────────────────────────────
  useEffect(() => {
    if (!profile?.id) return

    const socket = io({ transports: ['websocket'] })
    socketRef.current = socket

    // Unirse al room personal para recibir eventos dirigidos
    socket.on('connect', () => {
      socket.emit('join', profile.id)
    })

    // Escuchar llamada entrante (HUL06, HUL07)
    socket.on('llamada:entrante', (data) => {
      setLlamadaEntrante(data)
    })

    // Si la llamada fue cancelada o finalizada desde el server
    socket.on('llamada:estado', ({ estado }) => {
      if (estado !== 'en_curso') setLlamadaEntrante(null)
    })

    // Escuchar chat entrante (HUC05, HUC06)
    socket.on('chat:entrante', (data) => {
      setChatEntrante(data)
    })

    socket.on('chat:estado', ({ id_chat, estado }) => {
      if (estado !== 'en_curso') {
        setChatEntrante((prev) => (prev?.id_chat === id_chat ? null : prev))
      }
    })

    return () => {
      socket.disconnect()
    }
  }, [profile?.id])

  useEffect(() => {
    if (!profile?.id) return

    let isMounted = true
    const fetchMisSimulaciones = async () => {
      setLoadingQueue(true)
      try {
        const res = await fetch(`/api/simulaciones/mis-simulaciones/${profile.id}`)
        const data = await res.json()
        if (res.ok && isMounted) {
          setAsignaciones(data.asignaciones || [])
        }
      } catch (err) {
        console.error('Error cargando simulaciones asignadas:', err)
      } finally {
        if (isMounted) setLoadingQueue(false)
      }
    }

    fetchMisSimulaciones()
    return () => {
      isMounted = false
    }
  }, [profile?.id])

  // Atender llamada asignada directamente desde el panel
  const handleAtenderLlamada = async (sim) => {
    if (!profile?.id || !sim?.id_simulacion) return
    try {
      const res = await fetch('/api/llamadas/iniciar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile_id: profile.id,
          id_simulacion: sim.id_simulacion,
          iniciada_por: profile.id,
        }),
      })
      const data = await res.json()
      if (res.ok && data.llamada?.id_llamada) {
        navigate(`/llamada/${data.llamada.id_llamada}`)
      } else if (res.status === 409) {
        // Ya tiene una llamada en curso, consultamos para redirigirlo
        const resActiva = await fetch(`/api/llamadas?estado=en_curso`)
        const dataActiva = await resActiva.json()
        const miLlamada = dataActiva.llamadas?.find((l) =>
          l.participante_llamada?.some((p) => p.profile_id === profile.id)
        )
        if (miLlamada?.id_llamada) {
          navigate(`/llamada/${miLlamada.id_llamada}`)
        } else {
          alert('Ya tienes una llamada en curso.')
        }
      } else {
        alert(data.error || 'No se pudo iniciar la llamada')
      }
    } catch (err) {
      console.error('Error al atender llamada:', err)
      alert('Error de conexión con el servidor')
    }
  }

  // Atender chat asignado directamente desde el panel (HUC05, HUC06)
  const handleAtenderChat = async (sim) => {
    if (!profile?.id || !sim?.id_simulacion) return
    try {
      const res = await fetch('/api/chats/iniciar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile_id: profile.id,
          id_simulacion: sim.id_simulacion,
          iniciada_por: profile.id,
        }),
      })
      const data = await res.json()
      if (res.ok && data.chat?.id_chat) {
        navigate(`/chat/${data.chat.id_chat}`)
      } else if (res.status === 409 && data.id_chat_activo) {
        navigate(`/chat/${data.id_chat_activo}`)
      } else {
        alert(data.error || 'No se pudo iniciar la sesión de chat')
      }
    } catch (err) {
      console.error('Error al atender chat:', err)
      alert('Error de conexión con el servidor')
    }
  }

  const firstName = profile?.first_name || 'Participante'
  const asignacionesVisibles = asignaciones.filter(
    (a) => a.simulacion && a.simulacion.estado !== 'inactiva'
  )

  return (
    <div style={{ backgroundColor: '#F8FAFC', minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <ParticipantNavbar />

      {/* Modal de llamada entrante */}
      {llamadaEntrante && (
        <IncomingCallModal
          llamada={llamadaEntrante}
          onAccept={() => setLlamadaEntrante(null)}
          onReject={async () => {
            // Notificar al servidor que fue rechazada
            try {
              await fetch(`/api/llamadas/${llamadaEntrante.id_llamada}/status`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ estado: 'rechazada' }),
              })
            } catch { /* silencioso */ }
            setLlamadaEntrante(null)
          }}
        />
      )}

      {/* Aviso de chat entrante */}
      {chatEntrante && (
        <div
          role="dialog"
          aria-label="Chat asignado entrante"
          style={{
            position: 'fixed', bottom: '1.5rem', right: '1.5rem', zIndex: 9999,
            backgroundColor: '#FFFFFF', borderRadius: '14px', border: '1px solid #DDD6FE',
            boxShadow: '0 20px 40px rgba(15, 23, 42, 0.2)', padding: '1.25rem',
            maxWidth: '340px', width: '100%',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.5rem' }}>
            <div style={{ width: '36px', height: '36px', borderRadius: '10px', backgroundColor: '#EDE9FE', color: '#6D28D9', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <MessageCircle size={18} />
            </div>
            <div>
              <p style={{ margin: 0, fontWeight: 700, fontSize: '0.92rem', color: '#1E293B' }}>
                Nuevo chat entrante
              </p>
              <p style={{ margin: 0, fontSize: '0.78rem', color: '#64748B' }}>
                {chatEntrante.simulacion?.nombre || 'Simulación de chat'}
              </p>
            </div>
          </div>
          <p style={{ margin: '0 0 0.85rem', fontSize: '0.78rem', color: '#475569' }}>
            Tiempo máximo de espera: <strong>{chatEntrante.tiempo_max_respuesta || 300} s</strong>
          </p>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button
              type="button"
              onClick={() => {
                const idChat = chatEntrante.id_chat
                setChatEntrante(null)
                navigate(`/chat/${idChat}`)
              }}
              className="btn-primary"
              style={{ flex: 1, justifyContent: 'center', padding: '0.55rem 0.9rem' }}
            >
              Atender chat
            </button>
            <button
              type="button"
              onClick={() => setChatEntrante(null)}
              style={{
                padding: '0.55rem 0.85rem', borderRadius: '8px', border: '1px solid #CBD5E1',
                backgroundColor: '#FFFFFF', color: '#64748B', fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer',
              }}
            >
              Después
            </button>
          </div>
        </div>
      )}

      <main className="main" style={{ flex: 1, padding: '2rem 1.5rem', maxWidth: '1200px', margin: '0 auto', width: '100%' }}>
        <div className="page-head">
          <div>
            <h1>Hola, {firstName} 👋</h1>
            <p>Este es tu panel para conectarte a las simulaciones de llamadas y chats.</p>
          </div>
        </div>

        {/* Selector de estado */}
        <section className="status-card">
          <div className="status-card__current">
            <span className={`status-dot status-dot--${status}`}></span>
            <div>
              <p className="status-card__label">Tu estado actual</p>
              <h2>
                {status === 'available' && 'Disponible'}
                {status === 'busy' && 'Ocupado'}
                {status === 'offline' && 'Desconectado'}
              </h2>
            </div>
          </div>

          <div className="status-options">
            <button
              className={`status-option ${status === 'available' ? 'status-option--active' : ''}`}
              onClick={() => setStatus('available')}
            >
              <span className="status-dot status-dot--available"></span>
              Disponible
            </button>
            <button
              className={`status-option ${status === 'busy' ? 'status-option--active' : ''}`}
              onClick={() => setStatus('busy')}
            >
              <span className="status-dot status-dot--busy"></span>
              Ocupado
            </button>
            <button
              className={`status-option ${status === 'offline' ? 'status-option--active' : ''}`}
              onClick={() => setStatus('offline')}
            >
              <span className="status-dot status-dot--offline"></span>
              Desconectado
            </button>
          </div>
        </section>

        {/* Métricas rápidas */}
        <section className="stats-grid">
          <div className="stat-card">
            <div className="stat-card__icon stat-card__icon--primary">
              <PhoneCall size={24} />
            </div>
            <div>
              <p className="stat-card__value">8</p>
              <p className="stat-card__label">Llamadas simuladas hoy</p>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-card__icon stat-card__icon--secondary">
              <MessageSquare size={24} />
            </div>
            <div>
              <p className="stat-card__value">5</p>
              <p className="stat-card__label">Chats simulados hoy</p>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-card__icon stat-card__icon--success">
              <Clock size={24} />
            </div>
            <div>
              <p className="stat-card__value">4:32</p>
              <p className="stat-card__label">Tiempo promedio de atención</p>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-card__icon stat-card__icon--primary">
              <Star size={24} />
            </div>
            <div>
              <p className="stat-card__value">92%</p>
              <p className="stat-card__label">Evaluación promedio</p>
            </div>
          </div>
        </section>

        {/* Cola de simulaciones */}
        <section className="queue-section">
          <div className="queue-section__head">
            <h3>Simulaciones asignadas</h3>
            <span className="queue-count">
              {loadingQueue
                ? 'Cargando...'
                : `${asignacionesVisibles.length} asignada${asignacionesVisibles.length === 1 ? '' : 's'}`}
            </span>
          </div>

          <div className="queue-list">
            {loadingQueue ? (
              <div style={{ padding: '2rem', textAlign: 'center', color: '#94A3B8' }}>
                <p style={{ margin: 0 }}>Cargando tus simulaciones...</p>
              </div>
            ) : asignacionesVisibles.length === 0 ? (
              <div
                style={{
                  padding: '2.5rem 1.5rem',
                  textAlign: 'center',
                  backgroundColor: '#F8FAFC',
                  borderRadius: '12px',
                  border: '1px dashed #CBD5E1',
                }}
              >
                <div
                  style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '50%',
                    backgroundColor: '#EFF4FF',
                    color: '#3B82F6',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    margin: '0 auto 0.75rem',
                  }}
                >
                  <CheckCircle2 size={24} />
                </div>
                <h4 style={{ margin: '0 0 0.35rem', color: '#1E293B', fontSize: '1rem', fontWeight: 600 }}>
                  ¡Todo al día!
                </h4>
                <p style={{ margin: 0, color: '#64748B', fontSize: '0.875rem' }}>
                  No tienes simulaciones asignadas por el momento. Tu supervisor te asignará nuevas prácticas pronto.
                </p>
              </div>
            ) : (
              asignacionesVisibles.map((asig) => {
                const sim = asig.simulacion || {}
                const isChat = sim.tipo === 'chat'
                const isLlamada = sim.tipo === 'llamada'
                const categoriaChat = sim.parametros?.categoria

                return (
                  <div key={asig.id_participante || sim.id_simulacion} className="queue-item">
                    <div
                      className={`queue-item__type ${
                        isChat ? 'queue-item__type--chat' : 'queue-item__type--call'
                      }`}
                    >
                      {isChat ? <MessageCircle size={20} /> : isLlamada ? <Phone size={20} /> : <Layers size={20} />}
                    </div>
                    <div className="queue-item__info">
                      <p className="queue-item__name" style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                        <span>{sim.nombre || 'Simulación de práctica'}</span>
                        {(isChat || sim.tipo === 'mixto') && categoriaChat && (
                          <span style={{
                            fontSize: '0.7rem', fontWeight: 600, padding: '0.1rem 0.45rem',
                            borderRadius: '999px', backgroundColor: '#EDE9FE', color: '#6D28D9',
                          }}>
                            {categoriaChat}
                          </span>
                        )}
                      </p>
                      <p className="queue-item__meta">
                        {sim.descripcion ||
                          `${isChat ? 'Chat en vivo' : 'Llamada telefónica'} · Modalidad ${
                            sim.modalidad || 'individual'
                          }`}
                      </p>
                    </div>
                    {sim.estado === 'cancelada' ? (
                      <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#B91C1C' }}>Cancelada</span>
                    ) : (
                      <button
                        className="btn-primary"
                        style={{ padding: '0.55rem 1.15rem' }}
                        onClick={() => {
                          if (isLlamada) {
                            handleAtenderLlamada(sim)
                          } else {
                            handleAtenderChat(sim)
                          }
                        }}
                      >
                        {isChat ? 'Atender chat' : 'Atender llamada'}
                      </button>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </section>
      </main>
    </div>
  )
}
