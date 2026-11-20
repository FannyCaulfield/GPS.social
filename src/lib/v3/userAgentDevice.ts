/**
 * « Votre historique » (13/11/2026) : un consentement montre le navigateur et l'appareil
 * d'où il a été donné (« Firefox · Mac »), JAMAIS l'adresse IP. Tiré du user agent enregistré avec
 * le consentement, sans dépendance : les cas courants seulement ; un user agent vide, inconnu ou
 * illisible → null (la page n'affiche rien).
 */

export type UserAgentDevice = { browser: string | null; device: string | null }

function browserOf(ua: string): string | null {
  // L'ordre compte : Edge, Opera, Samsung et les navigateurs iOS se disent aussi « Chrome » ou « Safari ».
  if (/\bEdg(e|A|iOS)?\//.test(ua)) return 'Edge'
  if (/\b(OPR|Opera)\//.test(ua)) return 'Opera'
  if (/\bSamsungBrowser\//.test(ua)) return 'Samsung Internet'
  if (/\b(Firefox|FxiOS)\//.test(ua)) return 'Firefox'
  if (/\bCriOS\//.test(ua)) return 'Chrome'
  if (/\b(Chrome|Chromium)\//.test(ua)) return 'Chrome'
  if (/\bVersion\/[\d.]+.*\bSafari\//.test(ua) || (/\bAppleWebKit\//.test(ua) && /\b(iPhone|iPad)\b/.test(ua))) return 'Safari'
  return null
}

function deviceOf(ua: string): string | null {
  if (/\biPhone\b/.test(ua)) return 'iPhone'
  if (/\biPad\b/.test(ua)) return 'iPad'
  if (/\bAndroid\b/.test(ua)) return 'Android'
  if (/\bWindows\b/.test(ua)) return 'Windows'
  if (/\bMacintosh\b|\bMac OS X\b/.test(ua)) return 'Mac'
  if (/\bCrOS\b/.test(ua)) return 'Chromebook'
  if (/\bLinux\b/.test(ua)) return 'Linux'
  return null
}

/** Le navigateur et l'appareil d'un user agent ; null si on ne reconnaît ni l'un ni l'autre. */
export function userAgentDevice(userAgent: string | null | undefined): UserAgentDevice | null {
  const ua = (userAgent ?? '').trim()
  if (!ua || ua.length > 1024) return null
  const result = { browser: browserOf(ua), device: deviceOf(ua) }
  return result.browser || result.device ? result : null
}

/** « Firefox · Mac », « Safari », « Android » ; null : rien à montrer. */
export function userAgentLabel(device: UserAgentDevice | null | undefined): string | null {
  if (!device) return null
  const parts = [device.browser, device.device].filter((part): part is string => !!part)
  return parts.length > 0 ? parts.join(' · ') : null
}
