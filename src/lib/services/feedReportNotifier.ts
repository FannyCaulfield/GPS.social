import nodemailer from 'nodemailer'
import logger from '../log_utils'
import { feedReportMail, feedReportTelegramText, type FeedReportNotice } from '../v3/feedReport'

/**
 * Prévenir d'un signalement (F15 C2a) : un mail au support (le SMTP et le destinataire de
 * POST /api/support) ET un message Telegram (le bot et la conversation des alertes `/health`).
 *
 * - « Au mieux », JAMAIS bloquant, JAMAIS rejoué : la ligne de network.feed_reports est la
 *   vérité, elle est déjà écrite ; un échec est journalisé (source `FeedReport`) et avalé.
 * - Un seul essai par canal ; les deux partent en parallèle, l'un n'attend pas l'autre.
 * - Variable absente → pas d'appel, sans erreur : SMTP_HOST / EMAIL_USER pour le mail,
 *   TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID pour Telegram.
 * - Le jeton du bot est dans l'URL de l'API Telegram : il n'est JAMAIS journalisé — seuls un
 *   statut HTTP ou le nom d'une erreur le sont, et tout message d'erreur est expurgé du jeton.
 * - Telegram : ni l'identité de la personne qui signale, ni le texte du post, ni le commentaire
 *   (`feedReportTelegramText`) ; aperçu du lien coupé (il afficherait le texte du post).
 */
const TELEGRAM_TIMEOUT_MS = 5000
const SMTP_TIMEOUT_MS = 10000

export type FeedReportNotification = FeedReportNotice & { uri: string; author: string; comment: string | null }

function scrub(message: string, secret: string): string {
  return secret ? message.split(secret).join('[secret]') : message
}

async function sendMail(report: FeedReportNotification): Promise<void> {
  const host = process.env.SMTP_HOST
  const user = process.env.EMAIL_USER
  if (!host || !user) return

  try {
    const port = parseInt(process.env.SMTP_PORT || '587')
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: process.env.SMTP_PORT === '465',
      auth: { user, pass: process.env.EMAIL_PASS },
      connectionTimeout: SMTP_TIMEOUT_MS,
      socketTimeout: SMTP_TIMEOUT_MS,
    })
    // Texte brut seulement : le commentaire est une saisie libre, jamais rendue en HTML.
    await transporter.sendMail({ from: user, to: user, ...feedReportMail(report) })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    logger.logError('FeedReport', 'sendMail', `Feed report mail NOT sent: ${err.message}`, 'system', { reportId: report.id })
  }
}

async function sendTelegram(report: FeedReportNotification): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN
  const chatId = process.env.TELEGRAM_CHAT_ID
  if (!token || !chatId) return

  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: feedReportTelegramText(report),
        link_preview_options: { is_disabled: true },
      }),
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
    })
    if (!response.ok) {
      logger.logError('FeedReport', 'sendTelegram', `Feed report Telegram message NOT sent: HTTP ${response.status}`, 'system', { reportId: report.id })
    }
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    logger.logError('FeedReport', 'sendTelegram', `Feed report Telegram message NOT sent: ${scrub(`${err.name}: ${err.message}`, token)}`, 'system', {
      reportId: report.id,
    })
  }
}

/** Ne rejette jamais. */
export async function notifyFeedReport(report: FeedReportNotification): Promise<void> {
  await Promise.all([sendMail(report), sendTelegram(report)])
}
