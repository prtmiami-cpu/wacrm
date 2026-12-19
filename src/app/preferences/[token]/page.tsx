import { ConfirmSubscription } from './confirm-subscription'
import { verify } from '@/lib/marketing/core'
export const metadata = { referrer: 'no-referrer', robots: { index: false, follow: false } }
export default async function Preference({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const confirm = verify('confirm', token)
  const valid = confirm || verify('unsubscribe', token)
  return (
    <main className="mx-auto max-w-lg p-8">
      <h1 className="text-xl font-semibold">Preferências de e-mail</h1>
      {confirm ? (
        <ConfirmSubscription token={token} />
      ) : valid ? (
        <form className="mt-6" action={'/api/marketing/preferences/' + token} method="post">
          <button className="bg-primary text-primary-foreground rounded-lg px-5 py-3">
            Parar de receber e-mails
          </button>
        </form>
      ) : (
        <p>Link inválido ou expirado.</p>
      )}
    </main>
  )
}
