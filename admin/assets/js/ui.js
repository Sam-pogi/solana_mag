import { escapeHTML } from '../../../site/assets/js/shared/escape.js';
import { formatDate, formatDateTime } from '../../../site/assets/js/shared/format.js';

const toastRegion = document.querySelector('#toast-region');
const modalRoot = document.querySelector('#modal-root');

// Re-exports shared HTML escaping and English date formatting helpers.
export { escapeHTML, formatDate, formatDateTime };

// Displays a timed toast and optional retry control.
export function showToast(message, options = {})
{
    if (!toastRegion)
    {
        return;
    }

    const toast = document.createElement('div');
    toast.className = `toast${options.error ? ' toast-error' : ''}`;
    const text = document.createElement('span');
    text.textContent = message;
    toast.append(text);

    if (options.retry)
    {
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'toast-retry';
        retry.textContent = 'Retry';
        retry.addEventListener('click', () =>
        {
            toast.remove();
            options.retry();
        });
        toast.append(retry);
    }

    toastRegion.append(toast);
    window.setTimeout(() => toast.remove(), options.duration || 6000);
}

// Opens a modal and resolves when it is dismissed.
export function showModal(title, content, options = {})
{
    return new Promise((resolve) =>
    {
        const dialog = document.createElement('div');
        dialog.className = 'modal-backdrop';
        dialog.innerHTML = `
            <section class="modal-panel" role="dialog" aria-modal="true" aria-labelledby="modal-title">
                <header class="modal-header">
                    <h2 id="modal-title">${escapeHTML(title)}</h2>
                    <button class="icon-button" type="button" aria-label="Close dialog" data-close>×</button>
                </header>
                <div class="modal-content">${content}</div>
            </section>
        `;
        modalRoot.replaceChildren(dialog);

        const finish = (value) =>
        {
            dialog.remove();
            resolve(value);
        };

        dialog.querySelectorAll('[data-close]').forEach((button) =>
        {
            button.addEventListener('click', () => finish(false));
        });
        dialog.addEventListener('click', (event) =>
        {
            if (event.target === dialog)
            {
                finish(false);
            }
        });
        dialog.addEventListener('keydown', (event) =>
        {
            if (event.key === 'Escape')
            {
                finish(false);
            }
        });
        options.onReady?.(dialog, finish);
        dialog.querySelector('[data-autofocus]')?.focus();
    });
}

// Opens a confirmation dialog and resolves to the user's choice.
export function confirmDialog(message, options = {})
{
    return showModal(options.title || 'Please confirm', `
        <p class="confirm-message">${escapeHTML(message)}</p>
        <div class="modal-actions">
            <button type="button" class="button button-secondary" data-close>Cancel</button>
            <button type="button" class="button button-danger" data-confirm data-autofocus>
                ${escapeHTML(options.confirmLabel || 'Confirm')}
            </button>
        </div>
    `, {
        onReady(dialog, finish)
        {
            dialog.querySelector('[data-confirm]').addEventListener('click', () => finish(true));
        }
    });
}

// Opens a keyboard-accessible photo lightbox.
export function showLightbox(photos, startIndex = 0)
{
    if (!photos.length)
    {
        return;
    }

    let currentIndex = startIndex;
    const content = `
        <div class="lightbox-view">
            <button type="button" class="lightbox-arrow" data-previous aria-label="Previous photo">‹</button>
            <figure>
                <img data-lightbox-image alt="">
                <figcaption data-lightbox-caption></figcaption>
            </figure>
            <button type="button" class="lightbox-arrow" data-next aria-label="Next photo">›</button>
        </div>
    `;

    showModal('Photo preview', content, {
        onReady(dialog)
        {
            const image = dialog.querySelector('[data-lightbox-image]');
            const caption = dialog.querySelector('[data-lightbox-caption]');
            const update = () =>
            {
                const photo = photos[currentIndex];
                image.src = photo.url;
                image.alt = `Photo ${currentIndex + 1} of ${photos.length}`;
                caption.textContent = `${currentIndex + 1} of ${photos.length}`;
            };

            dialog.querySelector('[data-previous]').addEventListener('click', () =>
            {
                currentIndex = (currentIndex + photos.length - 1) % photos.length;
                update();
            });
            dialog.querySelector('[data-next]').addEventListener('click', () =>
            {
                currentIndex = (currentIndex + 1) % photos.length;
                update();
            });
            dialog.addEventListener('keydown', (event) =>
            {
                if (event.key === 'ArrowLeft')
                {
                    currentIndex = (currentIndex + photos.length - 1) % photos.length;
                    update();
                }

                if (event.key === 'ArrowRight')
                {
                    currentIndex = (currentIndex + 1) % photos.length;
                    update();
                }
            });
            update();
        }
    });
}

// Disables a button while retaining its normal label for restoration.
export function setBusy(button, busy, busyText = 'Please wait…')
{
    if (!button)
    {
        return;
    }

    if (busy)
    {
        button.dataset.originalText = button.textContent;
        button.textContent = busyText;
        button.disabled = true;
        return;
    }

    button.textContent = button.dataset.originalText || button.textContent;
    button.disabled = false;
}
