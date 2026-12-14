const wall = document.getElementById('messagesWall');
const status = document.getElementById('wallStatus');
const notes = new Map();
const tones = ['yellow', 'pink', 'mint', 'lavender', 'blue', 'lavender', 'yellow', 'pink', 'mint', 'pink', 'blue', 'yellow'];
const motionToggle = document.getElementById('toggleMotion');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const carouselRows = [];
const maxCarouselRows = 3;
const gridMessageLimit = 10;
let currentMessages = [];
let nextTone = 0;
let layoutFrame = 0;

motionToggle.addEventListener('click', () => {
    const paused = wall.classList.toggle('is-paused');
    motionToggle.setAttribute('aria-pressed', String(paused));
    motionToggle.querySelector('.motion-label').textContent = paused ? 'Resume motion' : 'Pause motion';
    motionToggle.querySelector('.motion-icon').textContent = paused ? '▶' : 'Ⅱ';
});

function scheduleCarouselLayout() {
    cancelAnimationFrame(layoutFrame);
    layoutFrame = requestAnimationFrame(layoutCarousel);
}

const carouselObserver = new ResizeObserver(scheduleCarouselLayout);
carouselObserver.observe(wall);
reducedMotion.addEventListener('change', () => arrangeMessages(currentMessages));

function duplicateNote(note) {
    const copy = note.cloneNode(true);
    copy.dataset.duplicate = '';
    copy.setAttribute('aria-hidden', 'true');
    copy.inert = true;
    return copy;
}

function layoutCarousel() {
    if (wall.dataset.layout !== 'carousel') return;
    // Each row supplies the square's height and width, including on resize.
    const rowHeight = carouselRows[0]?.element.getBoundingClientRect().height;
    if (rowHeight > 0) wall.style.setProperty('--note-width', `${rowHeight}px`);

    carouselRows.forEach((row, index) => {
        const originals = Array.from(row.sequence.children).filter(note => !note.hasAttribute('data-duplicate'));
        if (!originals.length) return;
        row.element.tabIndex = reducedMotion.matches ? -1 : 0;
        row.element.setAttribute('aria-label', reducedMotion.matches
            ? `Guest messages row ${index + 1}`
            : `Message carousel row ${index + 1}. Focus to pause.`);

        const previousAnimation = row.track.getAnimations().find(animation => animation.animationName === 'marquee-right');
        const directedProgress = previousAnimation?.effect.getComputedTiming().progress;
        const progress = directedProgress == null ? null : (index % 2 === 0 ? directedProgress : 1 - directedProgress);
        const previousDistance = Number(row.track.dataset.distance) || 0;
        row.sequence.querySelectorAll('[data-duplicate]').forEach(note => note.remove());
        row.copy?.remove();

        if (reducedMotion.matches) {
            row.element.classList.add('is-ready');
            return;
        }

        const gap = parseFloat(getComputedStyle(row.sequence).columnGap) || 0;
        const cardWidth = originals[0].getBoundingClientRect().width;
        const setWidth = (cardWidth + gap) * originals.length;
        const repetitions = Math.max(1, Math.ceil((row.element.clientWidth + cardWidth) / setWidth));
        for (let repetition = 1; repetition < repetitions; repetition++) {
            originals.forEach(note => row.sequence.append(duplicateNote(note)));
        }

        row.copy = row.sequence.cloneNode(true);
        row.copy.classList.add('marquee-copy');
        row.copy.setAttribute('aria-hidden', 'true');
        row.copy.inert = true;
        row.track.append(row.copy);

        const distance = row.sequence.getBoundingClientRect().width;
        const speed = [40, 34, 38][index];
        row.track.style.setProperty('--marquee-distance', `${distance}px`);
        row.track.style.setProperty('--marquee-duration', `${distance / speed}s`);
        row.track.dataset.distance = String(distance);
        row.element.classList.add('is-ready');

        // Preserve the travel distance on resize and when live messages change.
        const animation = row.track.getAnimations().find(item => item.animationName === 'marquee-right');
        if (animation) {
            const traveled = progress == null ? cardWidth * [0.15, 0.65, 0.35][index] : progress * previousDistance;
            animation.currentTime = traveled / speed * 1000;
        }
    });
}

function arrangeMessages(messages) {
    const layout = messages.length <= gridMessageLimit || reducedMotion.matches ? 'grid' : 'carousel';
    const changedLayout = wall.dataset.layout !== layout;
    wall.dataset.layout = layout;
    document.body.classList.toggle('wall-carousel', layout === 'carousel');
    motionToggle.hidden = layout === 'grid';

    if (layout === 'grid') {
        cancelAnimationFrame(layoutFrame);
        carouselRows.splice(0).forEach(row => carouselObserver.unobserve(row.sequence));
        wall.style.setProperty('--grid-count', Math.max(1, messages.length));
        // Move the original cards out of their rows before discarding the loop copies.
        wall.replaceChildren(...messages.map(message => notes.get(message.id).element));
    } else {
        if (changedLayout) wall.replaceChildren();
        arrangeCarousel(messages);
    }
}

function arrangeCarousel(messages) {
    const rowCount = Math.min(maxCarouselRows, messages.length);
    wall.style.setProperty('--carousel-rows', Math.max(1, rowCount));
    while (carouselRows.length > rowCount) {
        const row = carouselRows.pop();
        carouselObserver.unobserve(row.sequence);
        row.element.remove();
    }

    while (carouselRows.length < rowCount) {
        const element = document.createElement('div');
        element.className = 'marquee-row';
        element.tabIndex = 0;
        element.setAttribute('role', 'group');
        element.setAttribute('aria-label', `Message carousel row ${carouselRows.length + 1}. Focus to pause.`);
        const track = document.createElement('div');
        track.className = 'marquee-track';
        const sequence = document.createElement('div');
        sequence.className = 'marquee-sequence';
        track.append(sequence);
        element.append(track);
        wall.append(element);
        carouselRows.push({ element, track, sequence });
        carouselObserver.observe(sequence);
    }

    const rows = Array.from({ length: rowCount }, () => []);
    messages.forEach((message, index) => rows[index % rowCount].push(notes.get(message.id).element));
    rows.forEach((elements, index) => {
        const sequence = carouselRows[index].sequence;
        elements.forEach((element, position) => {
            if (sequence.children[position] !== element) sequence.insertBefore(element, sequence.children[position] || null);
        });
    });
    scheduleCarouselLayout();
}

function showStatus(message) {
    status.textContent = message;
    status.hidden = false;
    wall.setAttribute('aria-busy', 'false');
}

function updateNote(note, data) {
    const content = document.createElement(data.mode === 'draw' ? 'img' : 'p');
    if (data.mode === 'draw') {
        content.src = data.content;
        content.alt = `A drawing by ${data.name}`;
        content.loading = 'lazy';
    } else {
        content.textContent = data.content;
        content.dir = 'auto';
        content.tabIndex = 0;
    }

    const author = document.createElement('footer');
    const name = document.createElement('bdi');
    name.textContent = data.name;
    author.append(name);
    if (data.name.length > 50) author.tabIndex = 0;
    note.classList.toggle('sticky-note--long', data.mode === 'text' && data.content.length > 180);
    note.replaceChildren(content, author);
}

function renderMessages(rows) {
    const messages = [];
    let carouselChanged = false;
    rows.forEach(data => {
        if (!data || typeof data.content !== 'string' || !data.content.trim()) return;

        const mode = data.mode === 'draw' ? 'draw' : 'text';
        // The guest book saves drawings as PNG data URLs.
        if (mode === 'draw' && !/^data:image\/(png|jpeg|webp);base64,/i.test(data.content)) return;

        messages.push({
            id: String(data.id),
            name: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : 'Guest',
            content: data.content,
            mode,
            timestamp: Number(data.timestamp) || 0
        });
    });
    messages.sort((a, b) => b.timestamp - a.timestamp || b.id.length - a.id.length || b.id.localeCompare(a.id));

    const activeIds = new Set(messages.map(message => message.id));
    for (const [id, record] of notes) {
        if (!activeIds.has(id)) {
            record.element.remove();
            notes.delete(id);
            carouselChanged = true;
        }
    }

    messages.forEach(data => {
        let record = notes.get(data.id);
        if (!record) {
            const element = document.createElement('article');
            element.className = 'sticky-note';
            element.dataset.tone = tones[nextTone++ % tones.length];
            record = { element };
            notes.set(data.id, record);
            carouselChanged = true;
        }

        if (record.name !== data.name || record.content !== data.content || record.mode !== data.mode || record.timestamp !== data.timestamp) {
            updateNote(record.element, data);
            Object.assign(record, { name: data.name, content: data.content, mode: data.mode, timestamp: data.timestamp });
            carouselChanged = true;
        }
    });

    currentMessages = messages;
    const layout = messages.length <= gridMessageLimit || reducedMotion.matches ? 'grid' : 'carousel';
    if (carouselChanged || wall.dataset.layout !== layout) arrangeMessages(messages);

    wall.setAttribute('aria-busy', 'false');
    if (messages.length) {
        status.hidden = true;
    } else {
        showStatus('Your commitments belong here. Leave a message at the guest book to start the wall.');
    }
}

async function connectWall() {
    try {
        const { subscribeToMessages } = await import('./messages-store.js');
        subscribeToMessages(renderMessages, error => {
            console.error('Unable to sync the message wall:', error);
            showStatus(error.code === '42501'
                ? 'This wall does not have access to messages yet. Please contact the event organizer.'
                : 'Messages are unavailable right now. Please check the connection and reload.');
        });
    } catch (error) {
        console.error('Unable to connect the message wall:', error);
        showStatus('The message wall could not connect. Please check the connection and reload.');
    }
}

connectWall();
