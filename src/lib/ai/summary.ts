// Prompt for the "summarize conversation" copilot action.

export const SUMMARY_MAX_CHARS = 4000

export function buildSummaryPrompt(): string {
  return [
    'You summarize a WhatsApp conversation between a business (assistant) and a customer (user) for the sales team.',
    'Write in the same language the customer uses.',
    'Reply with at most 5 short bullet points, each starting with "- ", covering:',
    'what the customer wants, key details they gave (product, quantity, budget, dates),',
    'objections or open questions, what was promised by the business, and the next step.',
    'Do not invent anything that is not in the conversation. No preamble, no closing line.',
  ].join(' ')
}

/** Trims the model output to the stored column's limit. */
export function cleanSummary(text: string): string {
  const trimmed = text.trim()
  return trimmed.length > SUMMARY_MAX_CHARS ? trimmed.slice(0, SUMMARY_MAX_CHARS) : trimmed
}
