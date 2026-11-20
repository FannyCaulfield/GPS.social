/**
 * La version de l'app, lue au build (avis des beta testeurs, 13/11 : jointe à chaque étape
 * envoyée, `version`) : le commit court du dépôt où l'on construit (`deploy.sh` construit dans le dépôt
 * de la beta), sinon la date du build (`AAAA-MM-JJ`). Exposée au navigateur en
 * `NEXT_PUBLIC_BUILD_VERSION` (`src/lib/v3/betaSurvey.ts`, `buildVersion`).
 */
const { execSync } = require('node:child_process');

function buildVersion() {
  try {
    const commit = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (/^[0-9a-f]{4,40}$/.test(commit)) return commit;
  } catch {
    // Pas de git (archive, image) : la date.
  }
  return new Date().toISOString().slice(0, 10);
}

module.exports = { NEXT_PUBLIC_BUILD_VERSION: process.env.NEXT_PUBLIC_BUILD_VERSION || buildVersion() };
