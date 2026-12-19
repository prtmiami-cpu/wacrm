export async function submitConfirmation(token: string) {
  try {
    // A native POST under no-referrer can send Origin: null. Fetch in CORS
    // mode preserves Origin without sending the signed URL as Referer.
    const response = await fetch('/api/marketing/preferences/' + encodeURIComponent(token), {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
    })
    if (response.status === 200) return 'success'
    if (response.status === 410) return 'invalid'
  } catch {
    // Ambiguous results require another explicit click, never an automatic retry.
  }
  return 'error'
}
