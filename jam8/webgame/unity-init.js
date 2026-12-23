(function() {
  // Keep a single viewport meta and never lose viewport-fit=cover: without it
  // iOS keeps the layout viewport clear of the notch in landscape, which shows
  // as bars of page background down both sides of the game.
  var viewport = document.querySelector('meta[name="viewport"]');
  if (!viewport) {
    viewport = document.createElement('meta');
    viewport.name = 'viewport';
    document.getElementsByTagName('head')[0].appendChild(viewport);
  }
  viewport.setAttribute('content',
    'width=device-width, height=device-height, initial-scale=1.0, ' +
    'user-scalable=no, shrink-to-fit=yes, viewport-fit=cover');

  // Phones read ASTC textures and desktops DXT, so the build ships two data files.
  // An empty mobileDataUrl means the build has only the desktop one.
  function supportsAstc() {
    var gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return false;
    var supported = !!gl.getExtension('WEBGL_compressed_texture_astc');
    // browsers limit the number of live WebGL contexts, so give this one back
    var lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return supported;
  }

  var config = {
    arguments: [],
    dataUrl: 'Build/Web.data.unityweb',
    mobileDataUrl: 'Build/WebMobile.data.unityweb',
    frameworkUrl: 'Build/Web.framework.js.unityweb',
    codeUrl: 'Build/Web.wasm.unityweb',
    streamingAssetsUrl: 'StreamingAssets',
    companyName: 'ItWorks!',
    productName: 'Deal de la Muerta',
    productVersion: '0.2.4'
  };

  if (window.WGPlatform && window.WGPlatform.isMobile) {
    // a phone's 3x screen means over twice the pixels of 2x for a difference hard to see on it
    config.devicePixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    if (config.mobileDataUrl && supportsAstc()) config.dataUrl = config.mobileDataUrl;
  }

  createUnityInstance(document.querySelector('#unity-canvas'), config, function(progress) {
    // feeds the thin bar under the Play button
    if (typeof window.webgameSetProgress === 'function') window.webgameSetProgress(progress);
  }).then(function(unityInstance) {
    window.unityInstance = unityInstance;
    if (typeof window.webgameSetProgress === 'function') window.webgameSetProgress(1);
    if (typeof window.webgameOnInstanceReady === 'function') window.webgameOnInstanceReady(unityInstance);
  }).catch(function(message) {
    alert(message);
  });
})();
