/**
 * Outbound email. SMTP is optional (PRD 13.3). Without it, Command logs the
 * message to the server console, and the UI shows invitation links so admins
 * can share them by hand. Phase 0 ships the log transport only. An SMTP
 * transport is a Phase 1 item.
 */
export async function sendMail(message: { to: string; subject: string; text: string }) {
  console.info(`[mail] to=${message.to} subject=${JSON.stringify(message.subject)}\n${message.text}`);
}
