import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { io } from 'socket.io-client'
import { MessageCircle } from 'lucide-react'

// HUC07: pestañas con los chats en curso del usuario y contador de mensajes nuevos.
// `nuevos` vive en la página para no perderse al cambiar de chat.
export default function MisChatsTabs({ profileId, idActual, nuevos, setNuevos }) {
  const navigate = useNavigate()
  const [chats, setChats] = useState([])
  const [recargas, setRecargas] = useState(0)

  // Cargar la lista al entrar, al cambiar de chat o cuando llega/cierra un chat
  useEffect(() => {
    if (!profileId) return
    fetch(`/api/chats/mis-chats/${profileId}`)
      .then((res) => res.json())
      .then((data) => setChats(data.chats || []))
      .catch(() => {})
  }, [profileId, idActual, recargas])

  // Escuchar todos los chats para contar mensajes de los que no están abiertos
  const idsChats = chats.map((c) => c.id_chat).join(',')
  useEffect(() => {
    if (!profileId) return
    const socket = io({ transports: ['websocket'] })
    socket.on('connect', () => {
      socket.emit('join', profileId)
      idsChats.split(',').filter(Boolean).forEach((idChat) => socket.emit('join_chat', idChat))
    })
    socket.on('chat:mensaje', ({ id_chat, mensaje }) => {
      if (String(id_chat) === String(idActual) || mensaje?.profile_id === profileId) return
      setNuevos((prev) => ({ ...prev, [id_chat]: (prev[id_chat] || 0) + 1 }))
    })
    socket.on('chat:entrante', () => setRecargas((n) => n + 1))
    socket.on('chat:estado', () => setRecargas((n) => n + 1))
    return () => socket.disconnect()
  }, [profileId, idActual, idsChats, setNuevos])

  if (chats.length < 2) return null

  return (
    <div style={{ display: 'flex', gap: '0.5rem', padding: '0.5rem 1rem', overflowX: 'auto', backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>
      {chats.map((c) => {
        const activo = String(c.id_chat) === String(idActual)
        const n = nuevos[c.id_chat] || 0
        return (
          <button
            key={c.id_chat}
            type="button"
            onClick={() => {
              setNuevos((prev) => ({ ...prev, [c.id_chat]: 0 })) // al abrirlo ya no son "nuevos"
              navigate(`/chat/${c.id_chat}`)
            }}
            title={c.escenario}
            style={{
              display: 'flex', alignItems: 'center', gap: '0.4rem', whiteSpace: 'nowrap',
              padding: '0.35rem 0.75rem', borderRadius: '999px', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer',
              border: `1px solid ${activo ? '#1E3A8A' : '#CBD5E1'}`,
              backgroundColor: activo ? '#1E3A8A' : '#FFFFFF',
              color: activo ? '#FFFFFF' : '#1E293B',
            }}
          >
            <MessageCircle size={13} />
            {c.con || c.escenario} · #{c.id_chat}
            {n > 0 && (
              <span style={{ backgroundColor: '#DC2626', color: '#FFFFFF', borderRadius: '999px', padding: '0 6px', fontSize: '0.7rem' }}>{n}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
