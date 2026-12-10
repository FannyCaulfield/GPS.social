/**
 * L'image de l'invitation (`GET /api/invite/image`, 10/12/2026) lit à l'exécution les polices de l'app,
 * le logo et les tokens de couleur (`src/lib/services/inviteImageService.tsx`) : le build autonome
 * (`output: 'standalone'`) ne les copierait pas sans cette liste.
 */
const outputFileTracingIncludes = {
  '/api/invite/image': [
    './public/fonts/GeneralSans_Complete/Fonts/OTF/GeneralSans-Regular.otf',
    './public/fonts/GeneralSans_Complete/Fonts/OTF/GeneralSans-Semibold.otf',
    './public/fonts/GeneralSans_Complete/Fonts/OTF/GeneralSans-Bold.otf',
    './public/v3/logo/gps-social-dark.svg',
    './src/app/tokens.css',
  ],
};

module.exports = { outputFileTracingIncludes };
