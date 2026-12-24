import { Marked } from 'marked'

// Markdown de lo que escribe una IA. Lo que responde puede venir influido por un registro o una
// página ajena, así que nada de HTML propio, ni imágenes que se carguen solas, ni enlaces raros.

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const md = new Marked({
  gfm: true, breaks: true,
  renderer: {
    html({ text }) { return esc(text) },
    image({ text }) { return esc(text) },
    link({ href, tokens }) {
      const inner = this.parser.parseInline(tokens)
      return /^https?:\/\//i.test(href) ? `<a data-href="${esc(href)}" title="${esc(href)}">${inner}</a>` : inner
    },
  },
})

/** Quita los bloques ```launcher``` (órdenes para el launcher), también uno a medio escribir. */
export const hideCalls = (text: string): string => text.replace(/```launcher[\s\S]*?(```|$)/g, '').replace(/`{1,3}l?a?u?n?c?h?e?$/, '').trim()

export const aiMarkdown = (text: string): string => md.parse(text, { async: false })
