const nameInput = document.getElementById('guestName');
const messageInput = document.getElementById('guestMessage');
const sendButton = document.getElementById('sendTextBtn');
const submitStatus = document.getElementById('submitStatus');
const success = document.getElementById('successNotif');
let sending = false;

window.goToStep = function(stepId) {
    document.querySelectorAll('.step').forEach(step => step.classList.remove('active'));
    const step = document.getElementById(stepId);
    step.classList.add('active');
    step.querySelector('input, textarea')?.focus({ preventScroll: true });
};

document.getElementById('nextToStep2').addEventListener('click', () => {
    if (!nameInput.value.trim() || !nameInput.reportValidity()) {
        nameInput.focus();
        return;
    }
    goToStep('step-3-text');
});

sendButton.addEventListener('click', async () => {
    if (sending) return;
    if (!messageInput.value.trim() || !messageInput.reportValidity()) {
        messageInput.focus();
        return;
    }
    if (!nameInput.value.trim() || !nameInput.reportValidity()) {
        goToStep('step-1');
        return;
    }

    sending = true;
    sendButton.disabled = true;
    sendButton.setAttribute('aria-busy', 'true');
    const label = sendButton.firstChild.textContent;
    sendButton.firstChild.textContent = 'Sending… ';
    submitStatus.hidden = true;
    const name = nameInput.value.trim();
    const content = messageInput.value.trim();

    try {
        const { submitMessage } = await import('./messages-store.js');
        await submitMessage(name, content);
        success.classList.add('show');
        document.getElementById('closeSuccessBtn').focus({ preventScroll: true });
    } catch (error) {
        console.error('Unable to submit message:', error);
        submitStatus.textContent = 'Your message could not be sent. Please check the connection and try again.';
        submitStatus.hidden = false;
    } finally {
        sending = false;
        sendButton.disabled = false;
        sendButton.removeAttribute('aria-busy');
        sendButton.firstChild.textContent = label;
    }
});

document.getElementById('closeSuccessBtn').addEventListener('click', () => {
    success.classList.remove('show');
    nameInput.value = '';
    messageInput.value = '';
    submitStatus.hidden = true;
    goToStep('step-1');
});
