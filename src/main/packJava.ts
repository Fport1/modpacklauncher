// RAM y argumentos de Java que trae un modpack.
//
// Llegan como valores de la instancia, pero nunca pisan lo que el jugador haya cambiado
// a mano. Para saberlo, la instancia guarda en `packJava` lo último que puso el modpack.
// Si el valor actual coincide con eso, vino del modpack y se puede cambiar. Si no
// coincide, lo puso el jugador y se respeta.
import os from 'os'
import type { PackJavaSettings } from '../shared/types'
import { loadInstances, updateInstance } from './instances'

/** Lo que pone el launcher al crear una instancia: si sigue así, el jugador no lo ha tocado. */
const DEFAULTS = { maxMemory: 4096, minMemory: 512, jvmArgs: '' }

const norm = (s: string | undefined): string => (s ?? '').trim()

/** La mitad de la RAM del equipo, en MB, en múltiplos de 256. */
export function halfSystemRamMb(): number {
  return Math.max(1024, Math.floor(os.totalmem() / 1024 / 1024 / 2 / 256) * 256)
}

/**
 * Aplica a la instancia la configuración de Java del modpack.
 * Devuelve un aviso para el jugador si hubo que bajar la RAM; si no, null.
 */
export async function applyPackJava(instanceId: string, java: PackJavaSettings | undefined): Promise<string | null> {
  if (!java) return null
  const inst = (await loadInstances()).find((i) => i.id === instanceId)
  if (!inst) return null

  // Lo pedido, ajustado a este equipo
  const half = halfSystemRamMb()
  let max = java.maxMemory
  let warning: string | null = null
  if (max != null && max > half) {
    warning = `El modpack pide ${fmtGb(max)} de RAM y tu equipo tiene ${fmtGb(os.totalmem() / 1024 / 1024)}. Se le han puesto ${fmtGb(half)} (la mitad) para que el sistema no se quede sin memoria. Puedes cambiarlo en los ajustes de la instancia.`
    max = half
  }
  let min = java.minMemory
  if (min != null && max != null && min > max) min = max
  if (min != null && min > half) min = half

  const prev = inst.packJava
  // ¿Viene del modpack lo que tiene ahora? Sin registro previo, solo si sigue el valor por defecto.
  const fromPack = {
    maxMemory: prev ? inst.maxMemory === prev.maxMemory : (inst.maxMemory == null || inst.maxMemory === DEFAULTS.maxMemory),
    minMemory: prev ? inst.minMemory === prev.minMemory : (inst.minMemory == null || inst.minMemory === DEFAULTS.minMemory),
    jvmArgs: prev ? norm(inst.jvmArgs) === norm(prev.jvmArgs) : norm(inst.jvmArgs) === DEFAULTS.jvmArgs
  }

  const next = { ...inst }
  const record: PackJavaSettings = { ...(prev ?? {}) }
  let applied = false
  if (max != null && fromPack.maxMemory) { next.maxMemory = max; record.maxMemory = max; applied = true }
  if (min != null && fromPack.minMemory) {
    // Que la mínima nunca supere a la máxima que quede, sea del modpack o del jugador
    const cap = next.maxMemory ?? max ?? min
    next.minMemory = Math.min(min, cap); record.minMemory = next.minMemory; applied = true
  }
  if (java.jvmArgs != null && fromPack.jvmArgs) {
    const v = norm(java.jvmArgs)
    next.jvmArgs = v || undefined; record.jvmArgs = v; applied = true
  }
  if (!applied) {
    console.log(`[modpack] Java: el jugador tiene sus propios valores en ${inst.name}, no se tocan`)
    return null
  }
  next.packJava = record
  await updateInstance(next)
  console.log(`[modpack] Java de ${inst.name}: ${next.minMemory}-${next.maxMemory} MB${next.jvmArgs ? `, args: ${next.jvmArgs}` : ''}`)
  // El aviso solo tiene sentido si la RAM máxima del modpack llegó a aplicarse
  return fromPack.maxMemory ? warning : null
}

function fmtGb(mb: number): string {
  const gb = mb / 1024
  return `${gb % 1 ? gb.toFixed(1) : gb} GB`
}
