import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync('app-display.js', 'utf8');

function appBrowser({ fullscreen = true, standalone = false, failFullscreen = false, prefixed = false } = {}) {
    class Element {
        hidden = false;
        open = false;
        textContent = '';
        attributes = {};
        events = {};
        children = {};
        classList = { toggle() {} };
        setAttribute(name, value) { this.attributes[name] = value; }
        querySelector(selector) { return this.children[selector] ||= new Element(); }
        addEventListener(name, callback) { this.events[name] = callback; }
        append() {}
        showModal() { this.open = true; }
        close() { this.open = false; }
    }
    const root = new Element();
    const modes = {};
    const window = new Element();
    window.matchMedia = query => modes[query] ||= { matches: standalone && query.includes('standalone'), addEventListener() {} };
    const created = [];
    const document = new Element();
    document.documentElement = root;
    document.body = new Element();
    document.fullscreenEnabled = fullscreen;
    document.createElement = () => { const element = new Element(); created.push(element); return element; };
    const enter = async options => {
        if (failFullscreen) throw new Error('Fullscreen blocked');
        document.fullscreenOptions = options;
        document[prefixed ? 'webkitFullscreenElement' : 'fullscreenElement'] = root;
        document.events[prefixed ? 'webkitfullscreenchange' : 'fullscreenchange']();
    };
    const exit = async () => {
        document[prefixed ? 'webkitFullscreenElement' : 'fullscreenElement'] = null;
        document.events[prefixed ? 'webkitfullscreenchange' : 'fullscreenchange']();
    };
    if (fullscreen) {
        root[prefixed ? 'webkitRequestFullscreen' : 'requestFullscreen'] = enter;
        document[prefixed ? 'webkitExitFullscreen' : 'exitFullscreen'] = exit;
    }
    runInNewContext(source, { document, window, navigator: {} });
    return {
        window, document, controls: created[0], help: created[1],
        install: created[0].querySelector('#installApp'),
        full: created[0].querySelector('#fullscreenApp'),
        click: element => element.events.click(),
    };
}

test('fullscreen requests hide browser navigation and its exit control restores normal mode', async () => {
    const app = appBrowser();
    assert.equal(app.full.hidden, false);
    await app.click(app.full);
    assert.equal(app.document.fullscreenOptions.navigationUI, 'hide');
    assert.equal(app.full.attributes['aria-pressed'], 'true');
    assert.equal(app.install.hidden, true);
    await app.click(app.full);
    assert.equal(app.full.attributes['aria-pressed'], 'false');
    assert.equal(app.install.hidden, false);
});

test('unsupported browsers offer installation help without a broken fullscreen button', async () => {
    const app = appBrowser({ fullscreen: false });
    assert.equal(app.full.hidden, true);
    await app.click(app.install);
    assert.equal(app.help.open, true);
});

test('a denied fullscreen request opens useful recovery instructions', async () => {
    const app = appBrowser({ failFullscreen: true });
    await app.click(app.full);
    assert.equal(app.help.open, true);
    assert.match(app.help.querySelector('#appDisplayNotice').textContent, /could not enter fullscreen/);
    assert.equal(app.full.attributes['aria-pressed'], 'false');
});

test('older WebKit fullscreen APIs can enter and exit', async () => {
    const app = appBrowser({ prefixed: true });
    await app.click(app.full);
    assert.equal(app.full.attributes['aria-pressed'], 'true');
    await app.click(app.full);
    assert.equal(app.full.attributes['aria-pressed'], 'false');
});

test('an install prompt only appears after clicking and is consumed once', async () => {
    const app = appBrowser();
    let prompts = 0;
    let prevented = false;
    app.window.events.beforeinstallprompt({
        preventDefault() { prevented = true; },
        async prompt() { prompts++; },
        userChoice: Promise.resolve({ outcome: 'dismissed' }),
    });
    assert.equal(prevented, true);
    assert.equal(prompts, 0);
    await app.click(app.install);
    assert.equal(prompts, 1);
    assert.equal(app.install.hidden, false);
    await app.click(app.install);
    assert.equal(prompts, 1);
    assert.equal(app.help.open, true);
    app.window.events.appinstalled();
    assert.equal(app.install.hidden, true);
    assert.equal(app.help.open, false);
});

test('installed apps do not offer installation again', () => {
    const app = appBrowser({ standalone: true });
    assert.equal(app.install.hidden, true);
});

test('both install entries launch the intended page and reference real sized icons', () => {
    for (const [file, page] of [['manifest.webmanifest', 'index.html'], ['wall.webmanifest', 'landingpage.html']]) {
        const manifest = JSON.parse(readFileSync(file, 'utf8'));
        assert.equal(manifest.start_url, `./${page}`);
        assert.equal(manifest.display, 'fullscreen');
        assert.equal(existsSync(manifest.start_url), true);
        assert.ok(readFileSync(page, 'utf8').includes(`rel="manifest" href="${file}"`));
        for (const size of [192, 512]) {
            const icon = manifest.icons.find(item => item.sizes === `${size}x${size}`);
            const png = readFileSync(icon.src);
            assert.equal(png.readUInt32BE(16), size);
            assert.equal(png.readUInt32BE(20), size);
        }
        assert.equal(existsSync(manifest.icons.find(item => item.purpose === 'maskable').src), true);
    }
});
