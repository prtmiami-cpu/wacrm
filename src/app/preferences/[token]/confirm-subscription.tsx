'use client'

import { useState } from 'react'
import { submitConfirmation } from './submit-confirmation'

export function ConfirmSubscription({ token }: { token: string }) {
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<'success' | 'invalid' | 'error' | null>(null)

  async function confirm() {
    setPending(true)
    setResult(null)
    setResult(await submitConfirmation(token))
    setPending(false)
  }

  return (
    <div className="mt-6">
      {(!result || result === 'error') && (
        <button
          type="button"
          disabled={pending}
          className="bg-primary text-primary-foreground rounded-lg px-5 py-3"
          onClick={confirm}
        >
          {pending ? 'Confirmando…' : 'Confirmar inscrição'}
        </button>
      )}
      <p role="status">
        {result === 'success' && 'Preferência registrada.'}
        {result === 'invalid' && 'Link inválido ou expirado.'}
        {result === 'error' && 'Não foi possível confirmar. Tente novamente.'}
      </p>
      <noscript>Ative o JavaScript para confirmar sua inscrição.</noscript>
    </div>
  )
}
