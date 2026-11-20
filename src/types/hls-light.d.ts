// `hls.js/light` (sous-chemin de `exports`, sans types à lui) : la même API que `hls.js`, sans
// sous-titres, pistes audio ni DRM. Le lecteur vidéo du feed le charge au premier tap.
declare module 'hls.js/light' {
  export * from 'hls.js'
  export { default } from 'hls.js'
}
