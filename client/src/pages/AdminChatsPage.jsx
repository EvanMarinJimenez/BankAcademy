import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import AdminLayout from '../components/AdminLayout'
import ScenarioFormModal from '../components/ScenarioFormModal'
import {
  MessageCircle, Clock, Settings, Users, RefreshCw, Plus,
  Play, Edit2, AlertCircle, CheckCircle2, Timer, ShieldAlert,
  Unlock, ExternalLink, Loader2
} from 'lucide-react'

const ESTADO_CHAT_BADGE = {
  en_curso: { label: 'En curso', bg: '#DCFCE7', color: '#15803D' },
  finalizada: { label: 'Finalizada', bg: '#E0F2FE', color: '#0369A1' },
  expirado: { label: 'Tiempo agotado', bg: '#FEE2E2', color: '#B91C1C' },
  cancelada: { label: 'Cancelada', bg: '#F1F5F9', color: '#475569' },
}

function formatSegundos(seg) {
  if (seg === null || seg === undefined) return '—'
  const n = Number(seg)
  if (!Number.isFinite(n)) return '—'
  if (n < 60) return `${n} s`
  const min = Math.floor(n / 60)
  const rest = n % 60
  return rest > 0 ? `${min}m ${rest}s` : `${min} min`
}

function formatFechaHora(iso) {
  if (!iso) return '—'
  const str = String(iso).trim()
  const hasTz = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(str)
  return new Date(hasTz ? str : `${str}Z`).toLocaleString('es-MX', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  })
}

export default function AdminChatsPage() {
  const { profile } = useAuth()
  const navigate = useNavigate()

  // HUC06: Configuración global de tiempo máximo de espera
  const [config, setConfig] = useState({
    tiempo_max_respuesta_chat: 300,
    alerta_preventiva_porcentaje_chat: 75,
    accion_tiempo_espera_chat: 'alerta',
  })
  const [savingConfig, setSavingConfig] = useState(false)

  // HUC04: Escenarios de chat
  const [escenarios, setEscenarios] = useState([])
  const [disponibles, setDisponibles] = useState([])
  const [sesiones, setSesiones] = useState([])
  const [loading, setLoading] = useState(true)

  const [iniciandoKey, setIniciandoKey] = useState(null)
  const [liberando, setLiberando] = useState(false)
  const [toast, setToast] = useState(null)

  const [formModal, setFormModal] = useState({ isOpen: false, mode: 'create', scenario: null })

  const mostrarToast = (tipo, msg) => {
    setToast({ tipo, msg })
    setTimeout(() => setToast(null), 4500)
  }

  const obtenerDatosChats = useCallback(async () => {
    const [resCfg, resSims, resDisp, resChats] = await Promise.all([
      fetch('/api/chats/config'),
      fetch('/api/simulaciones?tipo=chat'),
      fetch('/api/chats/disponibles'),
      fetch('/api/chats'),
    ])

    const [dataCfg, dataSims, dataDisp, dataChats] = await Promise.all([
      resCfg.json(),
      resSims.json(),
      resDisp.json(),
      resChats.json(),
    ])

    return { resCfg, dataCfg, resSims, dataSims, resDisp, dataDisp, resChats, dataChats }
  }, [])

  const cargarTodo = useCallback(async () => {
    setLoading(true)
    try {
      const { resCfg, dataCfg, resSims, dataSims, resDisp, dataDisp, resChats, dataChats } =
        await obtenerDatosChats()
      if (resCfg.ok && dataCfg.config) setConfig(dataCfg.config)
      if (resSims.ok) setEscenarios(dataSims.simulaciones || [])
      if (resDisp.ok) setDisponibles(dataDisp.disponibles || [])
      else if (dataDisp.error) mostrarToast('error', dataDisp.error)
      if (resChats.ok) setSesiones(dataChats.chats || [])
    } catch {
      mostrarToast('error', 'Error de conexión con el servidor')
    } finally {
      setLoading(false)
    }
  }, [obtenerDatosChats])

  useEffect(() => {
    let activo = true
    obtenerDatosChats()
      .then(({ resCfg, dataCfg, resSims, dataSims, resDisp, dataDisp, resChats, dataChats }) => {
        if (!activo) return
        if (resCfg.ok && dataCfg.config) setConfig(dataCfg.config)
        if (resSims.ok) setEscenarios(dataSims.simulaciones || [])
        if (resDisp.ok) setDisponibles(dataDisp.disponibles || [])
        else if (dataDisp.error) mostrarToast('error', dataDisp.error)
        if (resChats.ok) setSesiones(dataChats.chats || [])
      })
      .catch(() => {
        if (activo) mostrarToast('error', 'Error de conexión con el servidor')
      })
      .finally(() => {
        if (activo) setLoading(false)
      })
    return () => {
      activo = false
    }
  }, [obtenerDatosChats])

  // HUC06: Guardar configuración global de tiempo máximo de espera
  const handleGuardarConfig = async (e) => {
    e.preventDefault()
    setSavingConfig(true)
    try {
      const res = await fetch('/api/chats/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tiempo_max_respuesta_chat: Number(config.tiempo_max_respuesta_chat),
          alerta_preventiva_porcentaje_chat: Number(config.alerta_preventiva_porcentaje_chat),
          accion_tiempo_espera_chat: config.accion_tiempo_espera_chat,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'No se pudo guardar la configuración')
      setConfig(data.config)
      mostrarToast('success', 'Tiempo máximo de espera global actualizado')
    } catch (err) {
      mostrarToast('error', err.message)
    } finally {
      setSavingConfig(false)
    }
  }

  // Iniciar o entrar a una sesión de chat con un participante
  const handleIniciarChat = async (item) => {
    if (item.chat_en_curso_id) {
      navigate(`/chat/${item.chat_en_curso_id}`)
      return
    }
    const key = `${item.participante.id}-${item.simulacion.id_simulacion}`
    setIniciandoKey(key)
    try {
      const res = await fetch('/api/chats/iniciar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile_id: item.participante.id,
          id_simulacion: item.simulacion.id_simulacion,
          iniciada_por: profile?.id,
        }),
      })
      const data = await res.json()
      if (res.status === 409 && data.id_chat_activo) {
        navigate(`/chat/${data.id_chat_activo}`)
        return
      }
      if (!res.ok) throw new Error(data.error || 'No se pudo iniciar el chat')
      if (data.chat?.id_chat) {
        navigate(`/chat/${data.chat.id_chat}`)
      }
    } catch (err) {
      mostrarToast('error', err.message)
    } finally {
      setIniciandoKey(null)
    }
  }

  const handleLiberarChats = async () => {
    if (!window.confirm('¿Finalizar todos los chats en curso?')) return
    setLiberando(true)
    try {
      const res = await fetch('/api/chats/liberar-todos', { method: 'POST' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Error al liberar chats')
      mostrarToast('success', data.message)
      cargarTodo()
    } catch (err) {
      mostrarToast('error', err.message)
    } finally {
      setLiberando(false)
    }
  }

  const chatsEnCurso = sesiones.filter((s) => s.estado === 'en_curso').length
  const totalExcedidos = sesiones.reduce((acc, s) => acc + (s.metricas?.fuera_de_tiempo || 0), 0)

  return (
    <AdminLayout pageTitle="Simulaciones" sectionTitle="Gestión de Chats">
      <div style={{ padding: '1.5rem 2rem 2.5rem', maxWidth: '1320px' }}>

        {/* Toast */}
        {toast && (
          <div
            role="status"
            style={{
              position: 'fixed', top: '1.25rem', right: '1.5rem', zIndex: 10000,
              display: 'flex', alignItems: 'center', gap: '0.6rem',
              padding: '0.85rem 1.2rem', borderRadius: '10px',
              backgroundColor: toast.tipo === 'error' ? '#FEF2F2' : '#ECFDF5',
              border: `1px solid ${toast.tipo === 'error' ? '#FCA5A5' : '#6EE7B7'}`,
              color: toast.tipo === 'error' ? '#B91C1C' : '#065F46',
              fontSize: '0.875rem', fontWeight: 600,
              boxShadow: '0 10px 25px rgba(15, 23, 42, 0.15)',
            }}
          >
            {toast.tipo === 'error' ? <AlertCircle size={17} /> : <CheckCircle2 size={17} />}
            <span>{toast.msg}</span>
          </div>
        )}

        {/* KPIs rápidos */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
          {[
            { label: 'Escenarios de chat', value: escenarios.length, icon: MessageCircle, bg: '#EDE9FE', color: '#6D28D9' },
            { label: 'Espera máxima global', value: formatSegundos(config.tiempo_max_respuesta_chat), icon: Timer, bg: '#EFF6FF', color: '#1D4ED8' },
            { label: 'Chats en curso', value: chatsEnCurso, icon: Users, bg: '#ECFDF5', color: '#059669' },
            { label: 'Respuestas fuera de tiempo', value: totalExcedidos, icon: ShieldAlert, bg: '#FEF2F2', color: '#DC2626' },
          ].map((kpi) => {
            const Icon = kpi.icon
            return (
              <div key={kpi.label} style={{
                backgroundColor: '#FFFFFF', padding: '1.15rem 1.35rem',
                borderRadius: '12px', border: '1px solid #E2E8F0',
                display: 'flex', alignItems: 'center', gap: '0.9rem',
              }}>
                <div style={{ width: '42px', height: '42px', borderRadius: '10px', backgroundColor: kpi.bg, color: kpi.color, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon size={20} />
                </div>
                <div>
                  <p style={{ fontSize: '0.78rem', color: '#64748B', margin: 0, fontWeight: 500 }}>{kpi.label}</p>
                  <h3 style={{ fontSize: '1.35rem', fontWeight: 700, color: '#1E293B', margin: '0.1rem 0 0' }}>{kpi.value}</h3>
                </div>
              </div>
            )
          })}
        </div>

        {/* HUC06: Configuración Global de Tiempo Máximo de Espera */}
        <section style={{
          backgroundColor: '#FFFFFF', borderRadius: '14px', border: '1px solid #E2E8F0',
          padding: '1.35rem 1.5rem', marginBottom: '1.5rem',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
              <div style={{ width: '36px', height: '36px', borderRadius: '9px', backgroundColor: '#EFF6FF', color: '#1E3A8A', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Settings size={18} />
              </div>
              <div>
                <h2 style={{ fontSize: '1rem', fontWeight: 700, color: '#1E293B', margin: 0 }}>
                  Tiempo Máximo de Espera Global (HUC06)
                </h2>
                <p style={{ fontSize: '0.8rem', color: '#64748B', margin: '0.1rem 0 0' }}>
                  Valor base aplicado a las sesiones de chat cuando el escenario no define un límite propio.
                </p>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '0.4rem' }}>
              {[60, 120, 180, 300].map((seg) => (
                <button
                  key={seg}
                  type="button"
                  onClick={() => setConfig((prev) => ({ ...prev, tiempo_max_respuesta_chat: seg }))}
                  style={{
                    padding: '0.35rem 0.7rem', borderRadius: '999px', fontSize: '0.76rem', fontWeight: 600,
                    border: `1px solid ${Number(config.tiempo_max_respuesta_chat) === seg ? '#1E3A8A' : '#CBD5E1'}`,
                    backgroundColor: Number(config.tiempo_max_respuesta_chat) === seg ? '#EFF6FF' : '#FFFFFF',
                    color: Number(config.tiempo_max_respuesta_chat) === seg ? '#1E3A8A' : '#475569',
                    cursor: 'pointer',
                  }}
                >
                  {formatSegundos(seg)}
                </button>
              ))}
            </div>
          </div>

          <form
            onSubmit={handleGuardarConfig}
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '1rem', alignItems: 'end' }}
          >
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#334155', marginBottom: '0.35rem' }}>
                Tiempo máximo de espera (segundos)
              </label>
              <input
                type="number"
                min="10"
                max="3600"
                value={config.tiempo_max_respuesta_chat}
                onChange={(e) => setConfig((prev) => ({ ...prev, tiempo_max_respuesta_chat: e.target.value }))}
                style={{
                  width: '100%', padding: '0.55rem 0.75rem', border: '1px solid #CBD5E1',
                  borderRadius: '8px', fontSize: '0.875rem', boxSizing: 'border-box',
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#334155', marginBottom: '0.35rem' }}>
                Alerta preventiva (% del tiempo)
              </label>
              <input
                type="number"
                min="50"
                max="95"
                value={config.alerta_preventiva_porcentaje_chat}
                onChange={(e) => setConfig((prev) => ({ ...prev, alerta_preventiva_porcentaje_chat: e.target.value }))}
                style={{
                  width: '100%', padding: '0.55rem 0.75rem', border: '1px solid #CBD5E1',
                  borderRadius: '8px', fontSize: '0.875rem', boxSizing: 'border-box',
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#334155', marginBottom: '0.35rem' }}>
                Acción al vencer el tiempo
              </label>
              <select
                value={config.accion_tiempo_espera_chat}
                onChange={(e) => setConfig((prev) => ({ ...prev, accion_tiempo_espera_chat: e.target.value }))}
                style={{
                  width: '100%', padding: '0.55rem 0.75rem', border: '1px solid #CBD5E1',
                  borderRadius: '8px', fontSize: '0.875rem', backgroundColor: '#FFFFFF', cursor: 'pointer',
                }}
              >
                <option value="alerta">Alertar y marcar fuera de tiempo</option>
                <option value="cerrar_chat">Cerrar chat automáticamente</option>
              </select>
            </div>

            <div>
              <button
                type="submit"
                disabled={savingConfig}
                style={{
                  width: '100%', padding: '0.6rem 1rem', borderRadius: '8px',
                  backgroundColor: '#1E3A8A', color: '#FFFFFF', border: 'none',
                  fontWeight: 600, fontSize: '0.875rem', cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.45rem',
                }}
              >
                {savingConfig && <Loader2 size={15} className="spin" />}
                {savingConfig ? 'Guardando...' : 'Guardar configuración'}
              </button>
            </div>
          </form>
        </section>

        {/* Grid: Participantes disponibles + Escenarios de chat (HUC04) */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: '1.5rem', marginBottom: '1.5rem' }}>

          {/* Iniciar chat con participante */}
          <section style={{ backgroundColor: '#FFFFFF', borderRadius: '14px', border: '1px solid #E2E8F0', padding: '1.35rem 1.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', gap: '0.5rem' }}>
              <div>
                <h2 style={{ fontSize: '1rem', fontWeight: 700, color: '#1E293B', margin: 0 }}>
                  Participantes Asignados a Chat
                </h2>
                <p style={{ fontSize: '0.78rem', color: '#64748B', margin: '0.15rem 0 0' }}>
                  Inicia una simulación en vivo como cliente para evaluar tiempos de respuesta.
                </p>
              </div>
              <div style={{ display: 'flex', gap: '0.45rem' }}>
                <button
                  type="button"
                  onClick={handleLiberarChats}
                  disabled={liberando || chatsEnCurso === 0}
                  title="Finalizar chats en curso"
                  style={{
                    padding: '0.45rem 0.7rem', borderRadius: '8px', border: '1px solid #CBD5E1',
                    backgroundColor: '#FFFFFF', color: '#475569', fontSize: '0.78rem', fontWeight: 600,
                    cursor: chatsEnCurso === 0 ? 'not-allowed' : 'pointer', opacity: chatsEnCurso === 0 ? 0.5 : 1,
                    display: 'flex', alignItems: 'center', gap: '0.35rem',
                  }}
                >
                  <Unlock size={14} />
                  Liberar
                </button>
                <button
                  type="button"
                  onClick={cargarTodo}
                  title="Recargar"
                  style={{
                    padding: '0.45rem', borderRadius: '8px', border: '1px solid #CBD5E1',
                    backgroundColor: '#FFFFFF', color: '#475569', cursor: 'pointer', display: 'flex',
                  }}
                >
                  <RefreshCw size={15} className={loading ? 'spin' : ''} />
                </button>
              </div>
            </div>

            {loading ? (
              <p style={{ color: '#94A3B8', fontSize: '0.875rem', margin: '1rem 0' }}>Cargando participantes...</p>
            ) : disponibles.length === 0 ? (
              <div style={{ padding: '1.75rem 1rem', textAlign: 'center', backgroundColor: '#F8FAFC', borderRadius: '10px', border: '1px dashed #CBD5E1' }}>
                <p style={{ margin: 0, fontSize: '0.85rem', color: '#64748B' }}>
                  No hay participantes asignados a escenarios de chat activos o programados.
                </p>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                {disponibles.map((item) => {
                  const key = `${item.participante.id}-${item.simulacion.id_simulacion}`
                  const isEnCurso = Boolean(item.chat_en_curso_id)
                  const maxEspera = item.simulacion.parametros?.tiempo_max_respuesta || config.tiempo_max_respuesta_chat
                  return (
                    <div
                      key={key}
                      style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                        gap: '0.75rem', padding: '0.8rem 0.95rem',
                        borderRadius: '10px', border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <p style={{ margin: 0, fontWeight: 600, fontSize: '0.875rem', color: '#1E293B' }}>
                          {item.participante.first_name} {item.participante.last_name}
                        </p>
                        <p style={{ margin: '0.15rem 0 0', fontSize: '0.76rem', color: '#64748B', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.simulacion.nombre} · Máx: {formatSegundos(maxEspera)}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleIniciarChat(item)}
                        disabled={iniciandoKey === key}
                        style={{
                          padding: '0.45rem 0.85rem', borderRadius: '8px', border: 'none',
                          backgroundColor: isEnCurso ? '#059669' : '#6D28D9',
                          color: '#FFFFFF', fontSize: '0.78rem', fontWeight: 600,
                          cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.35rem', flexShrink: 0,
                        }}
                      >
                        {isEnCurso ? <ExternalLink size={14} /> : <Play size={14} />}
                        {iniciandoKey === key ? 'Abriendo...' : isEnCurso ? 'Entrar al chat' : 'Iniciar chat'}
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          {/* HUC04: Escenarios de Chat y sus parámetros */}
          <section style={{ backgroundColor: '#FFFFFF', borderRadius: '14px', border: '1px solid #E2E8F0', padding: '1.35rem 1.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', gap: '0.5rem' }}>
              <div>
                <h2 style={{ fontSize: '1rem', fontWeight: 700, color: '#1E293B', margin: 0 }}>
                  Parámetros por Escenario (HUC04)
                </h2>
                <p style={{ fontSize: '0.78rem', color: '#64748B', margin: '0.15rem 0 0' }}>
                  Ajusta dificultad, tono, respuestas rápidas y tiempo límite por escenario.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFormModal({ isOpen: true, mode: 'create', scenario: null })}
                style={{
                  padding: '0.45rem 0.85rem', borderRadius: '8px', border: 'none',
                  backgroundColor: '#1E3A8A', color: '#FFFFFF', fontSize: '0.78rem', fontWeight: 600,
                  cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.35rem',
                }}
              >
                <Plus size={15} />
                Nuevo chat
              </button>
            </div>

            {escenarios.length === 0 ? (
              <div style={{ padding: '1.75rem 1rem', textAlign: 'center', backgroundColor: '#F8FAFC', borderRadius: '10px', border: '1px dashed #CBD5E1' }}>
                <p style={{ margin: 0, fontSize: '0.85rem', color: '#64748B' }}>
                  Aún no hay escenarios de chat creados.
                </p>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                {escenarios.map((sim) => {
                  const params = sim.parametros || {}
                  return (
                    <div
                      key={sim.id_simulacion}
                      style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                        gap: '0.75rem', padding: '0.8rem 0.95rem',
                        borderRadius: '10px', border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 600, fontSize: '0.875rem', color: '#1E293B' }}>{sim.nombre}</span>
                          {params.categoria && (
                            <span style={{ fontSize: '0.68rem', fontWeight: 600, padding: '0.1rem 0.45rem', borderRadius: '999px', backgroundColor: '#EDE9FE', color: '#6D28D9' }}>
                              {params.categoria}
                            </span>
                          )}
                        </div>
                        <p style={{ margin: '0.2rem 0 0', fontSize: '0.75rem', color: '#64748B' }}>
                          Espera máx: <strong>{formatSegundos(params.tiempo_max_respuesta || config.tiempo_max_respuesta_chat)}</strong>
                          {' · '}
                          Alerta: <strong>{params.alerta_preventiva_porcentaje || config.alerta_preventiva_porcentaje_chat}%</strong>
                          {' · '}
                          {params.accion_tiempo_excedido === 'cerrar_chat' ? 'Cierre automático' : 'Solo alerta'}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => setFormModal({ isOpen: true, mode: 'edit', scenario: sim })}
                        style={{
                          padding: '0.42rem 0.75rem', borderRadius: '8px', border: '1px solid #CBD5E1',
                          backgroundColor: '#FFFFFF', color: '#334155', fontSize: '0.78rem', fontWeight: 600,
                          cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.35rem', flexShrink: 0,
                        }}
                      >
                        <Edit2 size={14} />
                        Configurar
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        </div>

        {/* HUC05: Sesiones recientes y control de tiempos de respuesta */}
        <section style={{ backgroundColor: '#FFFFFF', borderRadius: '14px', border: '1px solid #E2E8F0', overflow: 'hidden' }}>
          <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <h2 style={{ fontSize: '1rem', fontWeight: 700, color: '#1E293B', margin: 0 }}>
                Sesiones de Chat y Tiempos de Respuesta (HUC05)
              </h2>
              <p style={{ fontSize: '0.78rem', color: '#64748B', margin: '0.15rem 0 0' }}>
                Seguimiento del tiempo promedio de respuesta por sesión y cumplimiento del límite configurado.
              </p>
            </div>
          </div>

          {sesiones.length === 0 ? (
            <div style={{ padding: '2.5rem', textAlign: 'center', color: '#94A3B8', fontSize: '0.875rem' }}>
              Todavía no se han ejecutado sesiones de chat.
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                <thead>
                  <tr style={{ backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>
                    {['Escenario', 'Participante', 'Inicio', 'Límite espera', 'Prom. respuesta', 'Fuera de tiempo', 'Estado', 'Acción'].map((h) => (
                      <th key={h} style={{
                        padding: '0.75rem 1rem', textAlign: 'left',
                        fontSize: '0.72rem', fontWeight: 700, color: '#64748B', textTransform: 'uppercase',
                      }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sesiones.map((s) => {
                    const agente = s.participante_chat?.find((p) => p.rol_chat !== 'cliente')?.profiles
                    const badge = ESTADO_CHAT_BADGE[s.estado] || ESTADO_CHAT_BADGE.finalizada
                    const m = s.metricas || {}
                    return (
                      <tr key={s.id_chat} style={{ borderBottom: '1px solid #F1F5F9' }}>
                        <td style={{ padding: '0.85rem 1rem', fontWeight: 600, color: '#1E293B' }}>
                          {s.simulacion?.nombre || `Chat #${s.id_chat}`}
                        </td>
                        <td style={{ padding: '0.85rem 1rem', color: '#475569' }}>
                          {agente ? `${agente.first_name} ${agente.last_name}` : '—'}
                        </td>
                        <td style={{ padding: '0.85rem 1rem', color: '#64748B' }}>
                          {formatFechaHora(s.fecha_inicio)}
                        </td>
                        <td style={{ padding: '0.85rem 1rem', color: '#475569', fontWeight: 500 }}>
                          {formatSegundos(s.tiempo_max_respuesta)}
                        </td>
                        <td style={{ padding: '0.85rem 1rem', color: '#1E293B', fontWeight: 600 }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                            <Clock size={13} color="#3B82F6" />
                            {formatSegundos(m.tiempo_respuesta_promedio)}
                          </span>
                        </td>
                        <td style={{ padding: '0.85rem 1rem' }}>
                          <span style={{
                            fontWeight: 700,
                            color: (m.fuera_de_tiempo || 0) > 0 ? '#DC2626' : '#059669',
                          }}>
                            {m.fuera_de_tiempo || 0} / {m.total_mensajes_cliente || 0}
                          </span>
                        </td>
                        <td style={{ padding: '0.85rem 1rem' }}>
                          <span style={{
                            fontSize: '0.72rem', fontWeight: 700, padding: '0.2rem 0.6rem',
                            borderRadius: '999px', backgroundColor: badge.bg, color: badge.color,
                          }}>
                            {badge.label}
                          </span>
                        </td>
                        <td style={{ padding: '0.85rem 1rem' }}>
                          <button
                            type="button"
                            onClick={() => navigate(`/chat/${s.id_chat}`)}
                            style={{
                              padding: '0.38rem 0.75rem', borderRadius: '6px',
                              border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF',
                              color: '#1E3A8A', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer',
                            }}
                          >
                            {s.estado === 'en_curso' ? 'Abrir chat' : 'Ver detalle'}
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <ScenarioFormModal
        key={`chat-${formModal.mode}-${formModal.scenario?.id_simulacion ?? 'new'}-${formModal.isOpen}`}
        isOpen={formModal.isOpen}
        mode={formModal.mode}
        scenario={formModal.scenario}
        defaultTipo="chat"
        onClose={() => setFormModal({ isOpen: false, mode: 'create', scenario: null })}
        onSuccess={() => {
          mostrarToast('success', 'Escenario de chat guardado')
          cargarTodo()
        }}
      />
    </AdminLayout>
  )
}
