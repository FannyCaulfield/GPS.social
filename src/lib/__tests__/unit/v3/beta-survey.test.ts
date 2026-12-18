import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { desktopTabForPath, isSurveyPath, tabForPath } from '@/lib/v3/appTabs'
import {
  BETA_SURVEY_EVENTS,
  SURVEY_EMAIL_MAX,
  SURVEY_SCALES,
  SURVEY_STEPS,
  SURVEY_TEXT_MAX,
  cleanSurveyText,
  countSurveyVisit,
  isBetaSurveyEnabled,
  isSurveyEmail,
  isSurveyFreeText,
  isSurveyFreeTextKey,
  missingRequired,
  questionVisible,
  readSurveyState,
  rememberSentStep,
  stepAnswerKeys,
  stepIsComplete,
  stepQuestions,
  surveyBannerVisible,
  surveyEmailInvalid,
  surveyStepData,
  writeSurveyState,
  type SurveyStep,
} from '@/lib/v3/betaSurvey'
import { desktopMapMode, isDesktopPanelPath, panelOpensOn } from '@/lib/v3/desktop'
import { V3_APP_SURVEY_PATH } from '@/lib/v3/routes'
import { isUmamiEventName } from '@/lib/v3/umami'

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')
const messages = (locale: 'fr' | 'en') => JSON.parse(read(`messages/${locale}.json`))
const step = (id: SurveyStep['id']) => SURVEY_STEPS.find((candidate) => candidate.id === id)!
const question = (key: string) => SURVEY_STEPS.flatMap((candidate) => stepQuestions(candidate)).find((candidate) => candidate.key === key)!

/** L'avis des beta testeurs (13/11, questionnaire du designer le 20/11 ; état : docs/etat/ETAT_avis_beta.md). */
describe('l’avis des beta testeurs : le questionnaire et ses codes', () => {
  it('cinq parties (les curseurs dans une partie à eux, 17/12), un événement de la liste fermée chacune ; plus rien de l’ancien questionnaire', () => {
    expect(SURVEY_STEPS.map((candidate) => `${candidate.id}:${candidate.event}`)).toEqual([
      'context:beta_survey_context_sent',
      'experience:beta_survey_experience_sent',
      'rating:beta_survey_rating_sent',
      'trust:beta_survey_trust_sent',
      'future:beta_survey_future_sent',
    ])
    for (const candidate of SURVEY_STEPS) expect(isUmamiEventName(candidate.event)).toBe(true)
    for (const name of Object.values(BETA_SURVEY_EVENTS)) expect(isUmamiEventName(name)).toBe(true)
    for (const old of ['beta_survey_1_you_sent', 'beta_survey_1_future_sent', 'beta_survey_2_usage_sent']) expect(isUmamiEventName(old)).toBe(false)
    const keys = SURVEY_STEPS.flatMap((candidate) => stepAnswerKeys(candidate))
    for (const gone of ['skill', 'discovered', 'heard', 'devices', 'interactions', 'display', 'rating', 'favorites']) expect(keys).not.toContain(gone)
  })

  it('les clés et les codes du cadrage du 20/11, inchangés par les cinq parties (17/12)', () => {
    expect(SURVEY_STEPS.map((candidate) => stepAnswerKeys(candidate))).toEqual([
      ['reason', 'reason_other', 'networks', 'networks_other'],
      ['success', 'blockers', 'blockers_other'],
      ['scale_interface', 'scale_content', 'scale_navigation', 'scale_reliability', 'friction'],
      ['trust', 'reassure', 'nps', 'nps_why'],
      ['future_use', 'wanted', 'wanted_other', 'one_thing', 'other_feedback', 'interview_email'],
    ])
    expect(question('networks')).toMatchObject({ options: ['x', 'bluesky', 'mastodon', 'linkedin', 'meta', 'youtube', 'other'] })
    expect(question('success')).toMatchObject({ options: ['yes', 'partly', 'no', 'unfinished'], required: true })
    expect([...SURVEY_SCALES]).toEqual([
      ['scale_interface', { min: 1, max: 5 }],
      ['scale_content', { min: 1, max: 5 }],
      ['scale_navigation', { min: 1, max: 5 }],
      ['scale_reliability', { min: 1, max: 5 }],
      ['trust', { min: 1, max: 5 }],
      ['nps', { min: 0, max: 10 }],
    ])
  })

  it('aucun code d’une liste à choix multiples ne contient _ (ils sont joints par _)', () => {
    for (const candidate of SURVEY_STEPS) {
      for (const item of stepQuestions(candidate)) {
        if (item.kind === 'multi') expect(item.options.filter((option) => option.includes('_'))).toEqual([])
      }
    }
  })

  it('une partie → ses codes : des codes joints dans l’ordre de la liste, deux raisons au plus, la version', () => {
    expect(surveyStepData(step('context'), { reason: ['map', 'migrate', 'inconnu'], networks: ['linkedin', 'x'] }, 'abc1234')).toEqual({
      reason: 'migrate_map',
      networks: 'x_linkedin',
      version: 'abc1234',
    })
    // Deux choix au plus, « Autre » compris : un troisième ne part pas.
    expect(surveyStepData(step('context'), { reason: ['news', 'other', 'map'], reason_other: 'Voir' }, 'v')).toEqual({
      reason: 'map_news',
      version: 'v',
    })
    expect(surveyStepData(step('experience'), { success: 'yes', success_other: 'x' }, 'v')).toEqual({ success: 'yes', version: 'v' })
  })

  it('un curseur non touché n’envoie rien ; touché, un nombre entier dans ses bornes', () => {
    expect(surveyStepData(step('rating'), {}, 'v')).toEqual({ version: 'v' })
    expect(surveyStepData(step('rating'), { scale_interface: 1, scale_content: 5, scale_navigation: 6, scale_reliability: 2.5 }, 'v')).toEqual({
      scale_interface: 1,
      scale_content: 5,
      version: 'v',
    })
    expect(surveyStepData(step('trust'), { trust: 4, nps: 0 }, 'v')).toEqual({ trust: 4, nps: 0, version: 'v' })
    expect(surveyStepData(step('trust'), { nps: 11 }, 'v')).toEqual({ version: 'v' })
    expect(surveyStepData(step('trust'), { trust: undefined }, 'v')).toEqual({ version: 'v' })
  })

  it('les conditions : les blocages si la réussite n’est pas complète ; « rassuré·e » si la confiance est à 3 ou moins', () => {
    const blockers = question('blockers')
    expect(questionVisible(blockers, {})).toBe(false)
    expect(questionVisible(blockers, { success: 'yes' })).toBe(false)
    for (const success of ['partly', 'no', 'unfinished']) expect(questionVisible(blockers, { success })).toBe(true)
    const reassure = question('reassure')
    expect(questionVisible(reassure, {})).toBe(false)
    expect(questionVisible(reassure, { trust: 3 })).toBe(true)
    expect(questionVisible(reassure, { trust: 1 })).toBe(true)
    expect(questionVisible(reassure, { trust: 4 })).toBe(false)
  })

  it('« hésité, perdu·e ou frustré·e » : seulement si l’une des quatre notes est à 3 ou moins (Fanny, 20/11)', () => {
    const friction = question('friction')
    expect(questionVisible(friction, {})).toBe(false)
    expect(questionVisible(friction, { scale_interface: 4, scale_content: 5, scale_navigation: 4, scale_reliability: 5 })).toBe(false)
    for (const key of ['scale_interface', 'scale_content', 'scale_navigation', 'scale_reliability']) {
      expect(questionVisible(friction, { scale_interface: 5, [key]: 3 })).toBe(true)
      expect(questionVisible(friction, { [key]: 1 })).toBe(true)
    }
    // Une note effacée (non touchée) ne l'ouvre pas ; la confiance non plus (une autre partie).
    expect(questionVisible(friction, { scale_navigation: undefined, trust: 1 })).toBe(false)
    // Elle suit les notes, dans leur partie (Fanny, 17/12) : plus rien d'elles dans « Expérience ».
    expect(surveyStepData(step('rating'), { scale_content: 2, friction: 'La carte' }, 'v')).toEqual({
      scale_content: 2,
      friction: 'La carte',
      version: 'v',
    })
    expect(surveyStepData(step('rating'), { scale_content: 4, friction: 'oublié' }, 'v')).toEqual({
      scale_content: 4,
      version: 'v',
    })
    expect(surveyStepData(step('rating'), { friction: 'oublié' }, 'v')).toEqual({ version: 'v' })
    expect(surveyStepData(step('experience'), { success: 'yes', scale_content: 2, friction: 'La carte' }, 'v')).toEqual({ success: 'yes', version: 'v' })
  })

  it('une question cachée n’envoie rien, même remplie avant que la réponse qui l’ouvre change', () => {
    const filled = { blockers: ['long', 'other'], blockers_other: 'Trop d’étapes' }
    expect(surveyStepData(step('experience'), { success: 'partly', ...filled }, 'v')).toEqual({
      success: 'partly',
      blockers: 'long_other',
      blockers_other: 'Trop d’étapes',
      version: 'v',
    })
    expect(surveyStepData(step('experience'), { success: 'yes', ...filled }, 'v')).toEqual({ success: 'yes', version: 'v' })
    expect(surveyStepData(step('trust'), { trust: 2, reassure: 'Savoir qui voit mes données' }, 'v')).toEqual({
      trust: 2,
      reassure: 'Savoir qui voit mes données',
      version: 'v',
    })
    expect(surveyStepData(step('trust'), { trust: 5, reassure: 'oublié' }, 'v')).toEqual({ trust: 5, version: 'v' })
    expect(surveyStepData(step('trust'), { reassure: 'oublié' }, 'v')).toEqual({ version: 'v' })
  })

  it('obligatoires : reason et success ; le reste ne bloque pas', () => {
    expect(missingRequired(step('context'), {})).toBe('reason')
    expect(stepIsComplete(step('context'), { reason: [] })).toBe(false)
    expect(stepIsComplete(step('context'), { reason: ['other'] })).toBe(true)
    expect(missingRequired(step('experience'), { blockers: ['long'] })).toBe('success')
    expect(stepIsComplete(step('experience'), { success: 'no' })).toBe(true)
    expect(stepIsComplete(step('rating'), {})).toBe(true)
    expect(stepIsComplete(step('trust'), {})).toBe(true)
    expect(stepIsComplete(step('future'), {})).toBe(true)
  })

  it('l’e-mail : facultatif, vérifié (format, 254 caractères au plus), il ne part que valide', () => {
    expect(isSurveyEmail('prenom.nom+beta@exemple.fr')).toBe(true)
    expect(isSurveyEmail('prénom@exemple.fr')).toBe(true)
    for (const bad of ['', 'prenom', 'prenom@exemple', '@exemple.fr', 'pre nom@exemple.fr', 'a@b@c.fr', 'a@exemple.fr\n', 'a@.fr']) expect(isSurveyEmail(bad)).toBe(false)
    const long = `${'a'.repeat(64)}@${'b'.repeat(SURVEY_EMAIL_MAX - 64 - 3)}.fr`
    expect(long).toHaveLength(SURVEY_EMAIL_MAX + 1)
    expect(isSurveyEmail(long)).toBe(false)
    expect(isSurveyEmail(long.slice(1))).toBe(true)
    expect(surveyEmailInvalid(step('future'), {})).toBe(false)
    expect(surveyEmailInvalid(step('future'), { interview_email: '   ' })).toBe(false)
    expect(surveyEmailInvalid(step('future'), { interview_email: 'prenom@exemple' })).toBe(true)
    expect(surveyStepData(step('future'), { interview_email: '  prenom@exemple.fr ' }, 'v')).toEqual({ interview_email: 'prenom@exemple.fr', version: 'v' })
    expect(surveyStepData(step('future'), { interview_email: 'prenom@exemple' }, 'v')).toEqual({ version: 'v' })
  })

  it('un texte libre : retours à la ligne et espaces répétés → une espace, 500 caractères au plus, rien s’il est vide', () => {
    expect(surveyStepData(step('future'), { future_use: '  Suivre\nmes   collègues !\t', one_thing: '   ' }, 'v')).toEqual({
      future_use: 'Suivre mes collègues !',
      version: 'v',
    })
    expect(cleanSurveyText('é'.repeat(600))).toHaveLength(SURVEY_TEXT_MAX)
    // Une moitié d'emoji coupée à 500 ne part pas.
    expect(cleanSurveyText(`${'a'.repeat(499)}🙂`)).toBe('a'.repeat(499))
    expect(isSurveyFreeText(cleanSurveyText('a\u0007b\nc'))).toBe(true)
    expect(isSurveyFreeText('a\nb')).toBe(false)
    expect(isSurveyFreeText('J’aime « ça » — 100 % 🙂')).toBe(true)
  })

  it('« Autre » choisi : son « Précisez » part sous <clé>_other ; « Autre » pas choisi, il ne part pas', () => {
    expect(surveyStepData(step('context'), { reason: ['other'], reason_other: ' Un\npodcast ', networks: ['x', 'other'], networks_other: 'Pixelfed' }, 'v')).toEqual({
      reason: 'other',
      reason_other: 'Un podcast',
      networks: 'x_other',
      networks_other: 'Pixelfed',
      version: 'v',
    })
    expect(surveyStepData(step('context'), { reason: ['map'], reason_other: 'oublié', networks: ['x'], networks_other: 'oublié' }, 'v')).toEqual({
      reason: 'map',
      networks: 'x',
      version: 'v',
    })
    expect(surveyStepData(step('future'), { wanted: ['other'], wanted_other: '' }, 'v')).toEqual({ wanted: 'other', version: 'v' })
  })

  it('les textes libres de chaque événement, et seulement là', () => {
    const expected: Record<string, string[]> = {
      beta_survey_context_sent: ['reason_other', 'networks_other'],
      beta_survey_experience_sent: ['blockers_other'],
      beta_survey_rating_sent: ['friction'],
      beta_survey_trust_sent: ['reassure', 'nps_why'],
      beta_survey_future_sent: ['future_use', 'wanted_other', 'one_thing', 'other_feedback'],
    }
    // L'ancien format (quatre parties) : `friction` encore accepté sur `experience`, le temps qu'une page ouverte avant le déploiement parte.
    const legacy = (event: string, key: string) => event === 'beta_survey_experience_sent' && key === 'friction'
    for (const [event, keys] of Object.entries(expected)) {
      for (const key of keys) expect(isSurveyFreeTextKey(event, key)).toBe(true)
      for (const [other, otherKeys] of Object.entries(expected)) {
        if (other !== event) for (const key of otherKeys) expect(isSurveyFreeTextKey(event, key)).toBe(legacy(event, key))
      }
    }
    expect(isSurveyFreeTextKey('beta_survey_experience_sent', 'friction')).toBe(true)
    // L'e-mail n'est pas un texte libre : il a sa propre règle (une adresse valide).
    expect(isSurveyFreeTextKey('beta_survey_future_sent', 'interview_email')).toBe(false)
    expect(isSurveyFreeTextKey(undefined, 'one_thing')).toBe(false)
  })

  it('les textes fr et en couvrent chaque partie, question, code, curseur ; plus de clé morte', () => {
    for (const locale of ['fr', 'en'] as const) {
      const t = messages(locale).v3Survey
      for (const candidate of SURVEY_STEPS) {
        expect(t.steps[candidate.id]).toBeTruthy()
        for (const item of stepQuestions(candidate)) {
          expect(t.questions[item.key]).toBeTruthy()
          if (item.kind === 'single' || item.kind === 'multi') for (const option of item.options) expect(t.options[item.key][option]).toBeTruthy()
          if (item.kind === 'scale') {
            expect(t.scales[item.key].min).toBeTruthy()
            expect(t.scales[item.key].max).toBeTruthy()
            if (item.group) expect(t.groups[item.group]).toBeTruthy()
          }
          if ((item.kind === 'single' || item.kind === 'multi') && item.required) expect(t.requiredMissing[item.key]).toBeTruthy()
        }
      }
      expect(Object.keys(t.steps)).toEqual(SURVEY_STEPS.map((candidate) => candidate.id))
      expect(Object.keys(t.questions).sort()).toEqual(SURVEY_STEPS.flatMap((candidate) => stepQuestions(candidate).map((item) => item.key)).sort())
      for (const gone of ['rows', 'short', 'thanks1Title', 'settingsRowResume', 'introPart2', 'ratingHint', 'favoritesHint']) expect(t[gone]).toBeUndefined()
      expect(messages(locale).v3App.nav.survey).toBeTruthy()
      expect(t.otherLabel).toBeTruthy()
    }
    const fr = messages('fr').v3Survey
    // Espaces insécables du français, « gps.social », l'e-mail dans l'intro.
    expect(fr.thanksTitle).toBe('Merci beaucoup\u00a0!')
    expect(fr.questions.reason).toBe('Pourquoi êtes-vous venu·e sur gps.social aujourd’hui\u00a0?')
    expect(fr.intro).toContain('sauf si vous laissez votre e-mail à la fin')
    expect(JSON.stringify(fr)).not.toMatch(/GPS[ .]Social|GPS\.social|'/)
  })
})

describe('l’avis des beta testeurs : la page, la barre, les Réglages', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('sur la beta seulement : NEXT_PUBLIC_BETA_SURVEY=true', () => {
    vi.stubEnv('NEXT_PUBLIC_BETA_SURVEY', '')
    expect(isBetaSurveyEnabled()).toBe(false)
    vi.stubEnv('NEXT_PUBLIC_BETA_SURVEY', 'true')
    expect(isBetaSurveyEnabled()).toBe(true)
  })

  it('/app/avis : dans le panneau sur desktop (la carte seule), l’onglet Réglages allumé sur mobile', () => {
    expect(V3_APP_SURVEY_PATH).toBe('/app/avis')
    expect(isDesktopPanelPath(V3_APP_SURVEY_PATH)).toBe(true)
    expect(panelOpensOn(V3_APP_SURVEY_PATH)).toBe(true)
    expect(desktopMapMode(V3_APP_SURVEY_PATH)).toBe('plain')
    expect(tabForPath(`/fr${V3_APP_SURVEY_PATH}`)).toBe('settings')
    expect(desktopTabForPath(V3_APP_SURVEY_PATH)).toBeNull()
    expect(isSurveyPath(`/en${V3_APP_SURVEY_PATH}/`)).toBe(true)
    expect(isSurveyPath('/app/soutenir')).toBe(false)
  })

  it('la barre : « Mon avis » au-dessus de « Soutenir » ; les Réglages : la ligne avant la première section', () => {
    const rail = read('src/components/v3/DesktopRail.tsx')
    expect(rail).toMatch(/<SurveyRailEntry[\s\S]*href=\{V3_APP_DONATE_PATH\}/)
    const settings = read('src/app/[locale]/(app)/app/settings/SettingsScreen.tsx')
    expect(settings).toMatch(/<SurveySettingsRow \/>\s*<SettingsSection title=\{t\('networks\.title'\)\}/)
    expect(read('src/app/[locale]/(app)/app/layout.tsx')).toContain('<SurveyBanner />')
  })
})

describe('l’avis des beta testeurs : ce que l’appareil retient', () => {
  beforeEach(() => {
    const store = () => {
      const values = new Map<string, string>()
      return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) }
    }
    vi.stubGlobal('window', { localStorage: store(), sessionStorage: store() })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('une visite par onglet ; le bandeau dès la 1ʳᵉ, puis à chaque visite', () => {
    expect(surveyBannerVisible(readSurveyState())).toBe(false)
    expect(countSurveyVisit().visits).toBe(1)
    expect(countSurveyVisit().visits).toBe(1)
    expect(surveyBannerVisible(readSurveyState())).toBe(true)
    // Vu pendant la 1ʳᵉ visite : il revient aux suivantes.
    expect(surveyBannerVisible(writeSurveyState({ visits: 1, bannerSeen: true }))).toBe(true)
    expect(surveyBannerVisible(writeSurveyState({ visits: 4 }))).toBe(true)
  })

  it('la croix le cache jusqu’à la visite suivante ; la première partie (Contexte) envoyée le retire pour de bon', () => {
    expect(surveyBannerVisible(writeSurveyState({ visits: 5, closedVisit: 5 }))).toBe(false)
    expect(surveyBannerVisible(writeSurveyState({ visits: 6 }))).toBe(true)
    rememberSentStep(step('experience'))
    expect(surveyBannerVisible(readSurveyState())).toBe(true)
    rememberSentStep(step('context'))
    expect(surveyBannerVisible(readSurveyState())).toBe(false)
    expect(surveyBannerVisible(writeSurveyState({ visits: 7 }))).toBe(false)
  })

  it('l’état d’avant (parties 1 / 2 du 13/11, `bannerDone` et `bannerVisit`) est oublié', () => {
    window.localStorage.setItem('op.v3.betaSurvey', JSON.stringify({ visits: 4, part1Sent: true, part2Done: false, bannerDone: true, bannerVisit: 3 }))
    expect(readSurveyState()).toEqual({ visits: 4, bannerSeen: false, closedVisit: undefined, answered: false })
    expect(surveyBannerVisible(readSurveyState())).toBe(true)
  })
})
