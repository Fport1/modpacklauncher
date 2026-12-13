// Enlace para instalar un modpack desde cualquier web: modpacklauncher://install?url=…
// Al pulsarlo se abre el launcher con la ventana de instalar ese modpack (no instala nada
// hasta que la persona lo confirme). Con shortcut=1 deja además su acceso directo.

export function installLink(manifestUrl: string, shortcut = true): string {
  return `modpacklauncher://install?url=${encodeURIComponent(manifestUrl)}${shortcut ? '&shortcut=1' : ''}`
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Un botón listo para pegar en una web. */
export function installButtonHtml(manifestUrl: string, name: string): string {
  return `<a href="${esc(installLink(manifestUrl))}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#22c55e;color:#fff;font-weight:600;text-decoration:none">Instalar ${esc(name)} en ModpackLauncher</a>`
}
