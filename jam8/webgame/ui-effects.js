/* ------------------------------------------------------------------
 * Audio gate. This file runs before the Unity loader, so every
 * AudioContext the engine creates goes through here: on a warm cache the
 * build boots before anyone pressed Play, and it would start its music
 * right away. Contexts stay suspended - and refuse to resume - until the
 * player presses the button.
 * ---------------------------------------------------------------- */
(function() {
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;

    var contexts = [];
    window.__wgAudioAllowed = false;

    function Gated(options) {
        var ctx = new Ctx(options);
        contexts.push(ctx);
        var resume = ctx.resume.bind(ctx);
        ctx.__wgResume = resume;
        ctx.resume = function() {
            if (window.__wgAudioAllowed) return resume();
            return Promise.resolve();
        };
        if (!window.__wgAudioAllowed) {
            try { ctx.suspend(); } catch (e) { /* nothing to suspend yet */ }
        }
        return ctx;
    }
    Gated.prototype = Ctx.prototype;

    window.AudioContext = Gated;
    window.webkitAudioContext = Gated;

    window.__wgAllowAudio = function() {
        window.__wgAudioAllowed = true;
        for (var i = 0; i < contexts.length; i++) {
            try { contexts[i].__wgResume(); } catch (e) { /* already gone */ }
        }
    };
})();

(function() {
    document.addEventListener('DOMContentLoaded', function(){
        requestAnimationFrame(function(){ document.body.classList.add('loaded'); });
    });
})();

/* ------------------------------------------------------------------
 * A long press on a touch screen fires contextmenu, which pops the
 * browser's menu over the game (and on some platforms is what a build
 * reads as a right click). The game gets the gesture instead.
 * ---------------------------------------------------------------- */
(function() {
    document.addEventListener('contextmenu', function(e) {
        e.preventDefault();
    });
})();

/* ------------------------------------------------------------------
 * Installability: Chrome only honours the manifest's fullscreen display
 * mode for an installed app, and it only offers to install a page that
 * has a service worker answering fetches.
 * ---------------------------------------------------------------- */
(function() {
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', function() {
        navigator.serviceWorker.register('./sw.js', { scope: './' })
            .catch(function() { /* http://, private mode - page still works */ });
    });
})();

/* ------------------------------------------------------------------
 * Fullscreen. Entering it needs a user gesture, so it rides along with
 * the Play press. Installed as a PWA the manifest already covers this,
 * but in a normal mobile tab this is what hides the browser chrome.
 * ---------------------------------------------------------------- */
window.webgameGoFullscreen = function() {
    var root = document.documentElement;
    var request = root.requestFullscreen || root.webkitRequestFullscreen ||
        root.webkitRequestFullScreen || root.mozRequestFullScreen || root.msRequestFullscreen;
    if (!request) return; // iPhone Safari: only the home-screen PWA goes fullscreen
    try {
        var result = request.call(root, { navigationUI: 'hide' });
        if (result && result.catch) result.catch(function() {});
    } catch (e) { /* refused - stay in the tab */ }
};

/* ------------------------------------------------------------------
 * iPhone and iPad have no fullscreen API for pages - the only way there
 * is a home-screen shortcut. Mention it once, quietly, and only where it
 * applies: iOS Safari in a regular tab.
 * ---------------------------------------------------------------- */
(function() {
    function isIOS() {
        var ua = navigator.userAgent || '';
        if (/iPad|iPhone|iPod/.test(ua)) return true;
        return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1; // iPadOS
    }

    function isSafari() {
        // the in-app browsers cannot add to the home screen the same way
        return !/CriOS|FxiOS|EdgiOS|OPiOS|GSA|FBAN|FBAV|Instagram|Line/i.test(navigator.userAgent || '');
    }

    function alreadyInstalled() {
        if (window.navigator.standalone === true) return true;
        if (!window.matchMedia) return false;
        return window.matchMedia('(display-mode: standalone)').matches ||
            window.matchMedia('(display-mode: fullscreen)').matches;
    }

    document.addEventListener('DOMContentLoaded', function() {
        var hint = document.getElementById('wg-ios-hint');
        if (!hint) return;
        if (!isIOS() || !isSafari() || alreadyInstalled()) return;
        hint.classList.add('is-shown');
        requestAnimationFrame(function() { hint.classList.add('is-on'); });
    });
})();

window.webgameHideIosHint = function() {
    var hint = document.getElementById('wg-ios-hint');
    if (hint) hint.classList.add('is-gone');
};

window.webgameLockLandscape = function() {
    try {
        if (screen.orientation && screen.orientation.lock) {
            var p = screen.orientation.lock('landscape');
            if (p && p.catch) p.catch(function() {}); // unsupported or not fullscreen yet
        }
    } catch (e) { /* desktop and iOS just say no */ }
};

/* ------------------------------------------------------------------
 * Portrait guard: on phones the game only makes sense in landscape,
 * so ask for a rotation every time the screen turns portrait.
 * ---------------------------------------------------------------- */
(function() {
    function isHandheld() {
        var coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
        var smallSide = Math.min(window.innerWidth, window.innerHeight);
        var uaMobile = /Android|iPhone|iPad|iPod|Windows Phone|Mobile/i.test(navigator.userAgent) ||
            (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); // iPadOS
        return (coarse || uaMobile) && smallSide <= 900;
    }

    function isPortrait() {
        if (window.matchMedia && window.matchMedia('(orientation: portrait)').matches) return true;
        return window.innerHeight > window.innerWidth;
    }

    function update() {
        document.body.classList.toggle('needs-rotate', isHandheld() && isPortrait());
    }

    document.addEventListener('DOMContentLoaded', update);
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', function(){
        // iOS reports stale dimensions right after the event
        update();
        setTimeout(update, 250);
    });
    if (window.matchMedia) {
        var mq = window.matchMedia('(orientation: portrait)');
        if (mq.addEventListener) mq.addEventListener('change', update);
        else if (mq.addListener) mq.addListener(update);
    }
    update();
})();

/* ------------------------------------------------------------------
 * Launch button + loading progress.
 * The game downloads in the background straight away; the button is
 * there so the player makes a gesture on the page, which is what lets
 * the browser play sound.
 * ---------------------------------------------------------------- */
(function() {
    var playBtn = null;
    var loading = null;
    var barFill = null;
    var label = null;

    var userStarted = false;
    var engineReady = false;
    var revealed = false;
    // Reveal Unity only after the HTML splash is at least 65% transparent.
    var OVERLAY_REVEAL_OPACITY = 0.35;

    // the bar chases the reported progress instead of snapping to it
    var target = 0;
    var shown = 0;
    var rafId = null;

    function unlockAudio() {
        try {
            var Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) return;
            var ctx = window.__wgAudioCtx || (window.__wgAudioCtx = new Ctx());
            if (ctx.state === 'suspended') ctx.resume();
            // a zero-length blip is enough to mark the context as user-activated
            var source = ctx.createBufferSource();
            source.buffer = ctx.createBuffer(1, 1, 22050);
            source.connect(ctx.destination);
            source.start(0);
        } catch (e) { /* audio stays muted until the engine asks for it */ }
    }

    // the audio gate at the top of this file keeps the engine quiet; this
    // opens it once the player has pressed the button
    function releaseEngineAudio() {
        if (typeof window.__wgAllowAudio === 'function') window.__wgAllowAudio();
    }

    // called from unity-init.js once the instance exists
    window.webgameOnInstanceReady = function() {
        if (userStarted) releaseEngineAudio();
    };

    function reveal() {
        if (revealed) return;
        revealed = true;
        if (typeof window.webgameFadeOutOverlay === 'function') window.webgameFadeOutOverlay();
        if (typeof window.webgameRevealCanvasWhenOverlayFaded === 'function') {
            window.webgameRevealCanvasWhenOverlayFaded(OVERLAY_REVEAL_OPACITY);
        }
    }

    // let the bar finish its run before the overlay goes away, and always give
    // the button-to-progress swap time to play out even on an instant load
    var startedAt = 0;
    var pending = null;
    var MIN_DWELL = 620;

    var MAX_WAIT = 1400;

    function maybeReveal() {
        if (!(userStarted && engineReady) || revealed || pending !== null) return;
        var elapsed = new Date().getTime() - startedAt;
        var delay;
        if (shown > 0.995) {
            delay = Math.max(MIN_DWELL - elapsed, 0);
        } else {
            // the bar has not arrived yet. It is eased in requestAnimationFrame,
            // which the browser pauses while the tab is hidden - waiting for it
            // would leave the player stuck on the loading screen, so cap the wait.
            delay = Math.max(Math.min(MAX_WAIT - elapsed, MAX_WAIT), 0);
        }
        pending = setTimeout(function() {
            pending = null;
            shown = target;   // snap the bar so it never freezes mid-way
            render();
            reveal();
        }, delay);
    }

    // iOS shows its motion-sensor prompt only from inside a user gesture. Asking here, before the
    // game is on screen, keeps the prompt from freezing a running scene; the game's WGGyroscope
    // bridge reads window.__wgMotionPermission instead of asking again.
    function requestMotionPermission() {
        if (typeof DeviceMotionEvent === 'undefined'
            || typeof DeviceMotionEvent.requestPermission !== 'function') return;
        // on a warm cache the game may have booted and asked on this same tap already
        if (window.__wgMotionPermission === 'pending' || window.__wgMotionPermission === 'granted') return;
        window.__wgMotionPermission = 'pending';
        try {
            window.__wgMotionPermissionPromise = DeviceMotionEvent.requestPermission().then(function(state) {
                window.__wgMotionPermission = state;
                return state;
            }, function() {
                window.__wgMotionPermission = 'failed';
                return 'failed';
            });
        } catch (e) {
            window.__wgMotionPermission = 'failed';
        }
    }

    function onPlay() {
        if (userStarted) return;
        userStarted = true;
        startedAt = new Date().getTime();
        // all of these must happen inside the gesture handler
        requestMotionPermission();
        if (typeof window.webgameGoFullscreen === 'function') window.webgameGoFullscreen();
        if (typeof window.webgameHideIosHint === 'function') window.webgameHideIosHint();
        releaseEngineAudio();
        unlockAudio();
        // orientation can only be locked once we are actually fullscreen
        setTimeout(function() {
            if (typeof window.webgameLockLandscape === 'function') window.webgameLockLandscape();
        }, 120);
        if (playBtn) playBtn.classList.add('is-gone');
        if (loading) loading.classList.add('is-on');
        maybeReveal();
    }

    document.addEventListener('DOMContentLoaded', function() {
        playBtn = document.getElementById('wg-play');
        loading = document.getElementById('wg-loading');
        barFill = document.getElementById('wg-bar-fill');
        label = document.getElementById('wg-loading-label');
        if (playBtn) playBtn.addEventListener('click', onPlay);
        render();
    });

    function render() {
        if (barFill) barFill.style.width = (shown * 100).toFixed(2) + '%';
        if (label) label.textContent = engineReady ? 'READY' : 'LOADING';
    }

    function tick() {
        rafId = null;
        var diff = target - shown;
        if (diff <= 0.0008) {
            shown = target;
            render();
            maybeReveal();
            return;
        }
        // exponential chase with a floor, so even a jump from 0 to 1 reads as motion
        shown = Math.min(target, shown + Math.max(diff * 0.075, 0.0022));
        render();
        rafId = requestAnimationFrame(tick);
    }

    function animateTo(value) {
        target = Math.max(target, Math.min(1, value));
        if (rafId === null) rafId = requestAnimationFrame(tick);
    }

    // called from unity-init.js while the build downloads
    window.webgameSetProgress = function(value) {
        if (typeof value !== 'number' || isNaN(value)) return;
        animateTo(value);
    };

    window.webgameMarkEngineReady = function() {
        engineReady = true;
        animateTo(1);
        render();
        maybeReveal();
    };
})();

// Expose UI effect functions to be triggered when the engine is loaded
window.webgameFadeOutOverlay = function() {
    var wrapper = document.querySelector('.wg-container');
    if (!wrapper) return;
    wrapper.classList.add('fade-out');
};

window.webgameRevealCanvas = function() {
    var canvas = document.getElementById('unity-canvas');
    if (!canvas) return;
    canvas.classList.add('visible');
    document.body.classList.add('game-on');
};

window.webgameRevealCanvasWhenOverlayFaded = function(targetOpacity) {
    var wrapper = document.querySelector('.wg-container');
    var revealed = false;
    var threshold = typeof targetOpacity === 'number' ? targetOpacity : 0.35;

    function revealCanvas() {
        if (revealed) return;
        revealed = true;
        if (typeof window.webgameRevealCanvas === 'function') window.webgameRevealCanvas();
    }

    function waitForFade() {
        if (!wrapper || parseFloat(window.getComputedStyle(wrapper).opacity) <= threshold) {
            revealCanvas();
            return;
        }
        window.requestAnimationFrame(waitForFade);
    }

    window.requestAnimationFrame(waitForFade);
};

// Fallback for pages that invoke the legacy combined callback directly.
window.webgameOnEngineLoaded = function() {
    if (typeof window.webgameFadeOutOverlay === 'function') window.webgameFadeOutOverlay();
    if (typeof window.webgameRevealCanvasWhenOverlayFaded === 'function') {
        window.webgameRevealCanvasWhenOverlayFaded(0.35);
    }
};

// Function to be called by the Unity build when the engine is ready.
// The overlay now waits for the player to press Play as well, so the
// reveal itself is handled by webgameMarkEngineReady().
window.engineLoaded = function() {
    if (typeof window.webgameMarkEngineReady === 'function') {
        window.webgameMarkEngineReady();
    } else {
        window.webgameOnEngineLoaded();
    }
};
