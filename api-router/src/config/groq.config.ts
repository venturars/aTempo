import type { GroqConfig } from 'atempo-sdk'

/** Modelo por defecto. Es el único sitio donde se nombra; GROQ_MODEL lo sustituye. */
export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b'

/** Única lectura de GROQ_API_KEY y del modelo: el resto del código recibe este objeto. */
export function readGroqConfig(): GroqConfig {
  return {
    apiKey: process.env.GROQ_API_KEY?.trim() || undefined,
    model: process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL,
  }
}
