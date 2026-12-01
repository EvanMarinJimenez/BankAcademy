import { randomUUID } from 'node:crypto'
import { supabaseAdmin } from './supabase.js'

// Sube un archivo a un bucket de Supabase Storage y devuelve su URL pública.
// El nombre es aleatorio para que la URL no se pueda adivinar.
export async function subirArchivo(bucket, carpeta, extension, buffer, contentType) {
  const ruta = `${carpeta}/${randomUUID()}.${extension}`
  const { error } = await supabaseAdmin.storage.from(bucket).upload(ruta, buffer, { contentType })
  if (error) throw error
  return supabaseAdmin.storage.from(bucket).getPublicUrl(ruta).data.publicUrl
}

// Borra un archivo a partir de su URL pública. Ignora URLs que no son del bucket.
export async function borrarArchivo(bucket, url) {
  const ruta = (url || '').split(`/storage/v1/object/public/${bucket}/`)[1]
  if (ruta) await supabaseAdmin.storage.from(bucket).remove([decodeURIComponent(ruta)])
}

// Convierte "data:...;base64,XXXX" (o base64 puro) en Buffer
export const base64ABuffer = (b64) => Buffer.from(b64.slice(b64.indexOf(',') + 1), 'base64')
