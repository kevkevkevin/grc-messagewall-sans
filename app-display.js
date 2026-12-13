(() => {
    const root = document.documentElement;
    const standalone = window.matchMedia('(display-mode: standalone)');
    const fullscreenDisplay = window.matchMedia('(display-mode: fullscreen)');
    let installPrompt = null;
    let installed = false;

    const controls = document.createElement('nav');
    controls.className = 'app-display-controls';
    controls.setAttribute('aria-label', 'App display');
    controls.setAttribute('inert', '');
    controls.innerHTML = `
        <button class="app-display-button" id="installApp" type="button" tabindex="-1">Install app</button>
        <button class="app-display-button" id="fullscreenApp" type="button" tabindex="-1" aria-pressed="false" hidden>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/></svg>
            <span>Full screen</span>
        </button>`;

    const help = document.createElement('dialog');
    help.className = 'app-install-dialog';
    help.setAttribute('aria-labelledby', 'appInstallTitle');
    help.innerHTML = `
        <span class="app-install-eyebrow">Your wall, everywhere</span>
        <h2 id="appInstallTitle">Make it an app.</h2>
        <p>Launch from your Home Screen to open without the browser address bar.</p>
        <p class="app-install-notice" id="appDisplayNotice" role="status" hidden></p>
        <dl>
            <div><dt>iPhone &amp; iPad</dt><dd>Open this page in Safari. Tap Share → Add to Home Screen. Turn on <strong>Open as Web App</strong> if offered, then tap Add.</dd></div>
            <div><dt>Android &amp; tablets</dt><dd>Open this page in Chrome. Use its menu → Install app or Add to Home screen, then follow the installation prompts.</dd></div>
            <div><dt>TV &amp; desktop</dt><dd>Choose <strong>Full screen</strong> on this page. If unavailable, use your browser’s fullscreen or kiosk setting. Press Esc or use the browser’s exit control to leave fullscreen.</dd></div>
        </dl>
        <p class="app-install-footnote">Install the guest book and message wall from their own pages to open the right screen. Device status icons may remain on some systems.</p>
        <form method="dialog"><button class="app-display-button" autofocus>Got it</button></form>`;
    document.body.append(controls, help);

    const installButton = controls.querySelector('#installApp');
    const fullscreenButton = controls.querySelector('#fullscreenApp');
    const fullscreenLabel = fullscreenButton.querySelector('span');
    const notice = help.querySelector('#appDisplayNotice');
    const fullscreenElement = () => document.fullscreenElement || document.webkitFullscreenElement;
    const isInstalled = () => installed || standalone.matches || navigator.standalone === true
        || (fullscreenDisplay.matches && !fullscreenElement());
    const canFullscreen = () => Boolean(
        (root.requestFullscreen && document.fullscreenEnabled !== false)
        || (root.webkitRequestFullscreen && document.webkitFullscreenEnabled !== false)
    );

    function syncDisplay() {
        const active = Boolean(fullscreenElement());
        installButton.hidden = isInstalled() || active;
        fullscreenButton.hidden = !active && (!canFullscreen() || (isInstalled() && fullscreenDisplay.matches));
        fullscreenButton.setAttribute('aria-pressed', String(active));
        fullscreenButton.setAttribute('aria-label', active ? 'Exit full screen' : 'Full screen');
        fullscreenButton.title = active ? 'Exit full screen' : 'Full screen';
        fullscreenLabel.textContent = active ? 'Exit full screen' : 'Full screen';
        controls.hidden = installButton.hidden && fullscreenButton.hidden;
        root.classList.toggle('app-is-fullscreen', active);
        root.classList.toggle('app-without-controls', controls.hidden);
    }

    function showHelp(message = '') {
        notice.textContent = message;
        notice.hidden = !message;
        if (!help.open) help.showModal();
    }

    window.addEventListener('beforeinstallprompt', event => {
        event.preventDefault();
        installPrompt = event;
        syncDisplay();
    });
    window.addEventListener('appinstalled', () => {
        installed = true;
        installPrompt = null;
        if (help.open) help.close();
        syncDisplay();
    });
    installButton.addEventListener('click', async () => {
        if (!installPrompt) return showHelp();
        const prompt = installPrompt;
        installPrompt = null;
        try {
            await prompt.prompt();
            await prompt.userChoice;
        } catch {
            showHelp('Use your browser’s menu to install this app.');
        }
    });
    fullscreenButton.addEventListener('click', async () => {
        try {
            if (fullscreenElement()) {
                if (document.exitFullscreen) await document.exitFullscreen();
                else await document.webkitExitFullscreen();
            } else if (root.requestFullscreen) {
                await root.requestFullscreen({ navigationUI: 'hide' });
            } else {
                await root.webkitRequestFullscreen();
            }
        } catch {
            showHelp('This browser could not enter fullscreen. Install the app on your Home Screen or use the browser’s fullscreen setting.');
        }
        syncDisplay();
    });
    document.addEventListener('fullscreenchange', syncDisplay);
    document.addEventListener('webkitfullscreenchange', syncDisplay);
    for (const mode of [standalone, fullscreenDisplay]) {
        if (mode.addEventListener) mode.addEventListener('change', syncDisplay);
        else mode.addListener(syncDisplay);
    }
    syncDisplay();
})();
