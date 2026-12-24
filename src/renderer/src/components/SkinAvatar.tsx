import { useEffect, useState } from 'react'

/** La cara de la skin de una cuenta premium (o su inicial si no se puede cargar) */
export default function SkinAvatar({ uuid, username }: { uuid: string; username: string; size?: number }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    setSrc(null)
    window.api.skin.getHead(uuid).then(setSrc).catch(() => setSrc(null))
  }, [uuid])

  if (!src) {
    return <span className="text-accent text-sm font-bold">{username[0].toUpperCase()}</span>
  }
  // Si la imagen no carga (sin conexión, sesión caducada) se vuelve a la inicial en vez de enseñar el texto alternativo
  return <img src={src} alt="" onError={() => setSrc(null)} className="w-full h-full object-cover" style={{ imageRendering: 'pixelated' }} draggable={false} />
}
