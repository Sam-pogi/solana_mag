import { escapeHTML } from './shared/escape.js';
import { getPhotoPath } from './data.js';

let activeLightbox = null;

// Opens an accessible photo lightbox with keyboard, swipe, and download controls.
export function openLightbox(photos, startIndex, title, onDownload, onDownloadError)
{
    closeLightbox();

    const usablePhotos = photos.filter((photo) => getPhotoPath(photo) || getPhotoPath(photo, true));

    if (!usablePhotos.length)
    {
        return;
    }

    const focusedElement = document.activeElement;
    const overlay = document.createElement('section');
    overlay.className = 'lightbox';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Photo viewer');
    overlay.innerHTML = `
        <div class="lightbox-toolbar">
            <div class="lightbox-title">${escapeHTML(title)}</div>
            <div class="lightbox-controls">
                <button class="icon-button lightbox-previous" type="button" aria-label="Previous photo">
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="m15 18-6-6 6-6"></path>
                    </svg>
                </button>
                <button class="button lightbox-download" type="button">Download</button>
                <button class="icon-button lightbox-close" type="button" aria-label="Close photo viewer">
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="m6 6 12 12M18 6 6 18"></path>
                    </svg>
                </button>
                <button class="icon-button lightbox-next" type="button" aria-label="Next photo">
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="m9 18 6-6-6-6"></path>
                    </svg>
                </button>
            </div>
        </div>
        <div class="lightbox-stage">
            <img class="lightbox-image" alt="">
        </div>
        <div class="lightbox-bottom" aria-live="polite"></div>
    `;
    document.body.append(overlay);

    const state = {
        photos: usablePhotos,
        index: Math.min(Math.max(Number(startIndex) || 0, 0), usablePhotos.length - 1),
        overlay,
        image: overlay.querySelector('.lightbox-image'),
        counter: overlay.querySelector('.lightbox-bottom'),
        focusedElement,
        onDownload,
        onDownloadError,
        pointerStart: null
    };
    activeLightbox = state;
    overlay.querySelector('.lightbox-close').addEventListener('click', closeLightbox);
    overlay.querySelector('.lightbox-previous').addEventListener('click', () =>
    {
        moveLightbox(-1);
    });
    overlay.querySelector('.lightbox-next').addEventListener('click', () =>
    {
        moveLightbox(1);
    });
    overlay.querySelector('.lightbox-download').addEventListener('click', downloadCurrentPhoto);
    overlay.querySelector('.lightbox-stage').addEventListener('pointerdown', rememberPointerStart);
    overlay.querySelector('.lightbox-stage').addEventListener('pointerup', handlePointerEnd);
    overlay.querySelector('.lightbox-stage').addEventListener('pointercancel', clearPointerStart);
    window.addEventListener('keydown', handleLightboxKeydown);
    renderLightboxPhoto();
    overlay.querySelector('.lightbox-close').focus();
}

// Closes the active photo viewer and restores focus to its opener.
function closeLightbox()
{
    if (!activeLightbox)
    {
        return;
    }

    const state = activeLightbox;
    activeLightbox = null;
    window.removeEventListener('keydown', handleLightboxKeydown);
    state.overlay.remove();

    if (state.focusedElement && typeof state.focusedElement.focus === 'function')
    {
        state.focusedElement.focus();
    }
}

// Updates the image source, alternative text, and current-photo counter.
function renderLightboxPhoto()
{
    const state = activeLightbox;

    if (!state)
    {
        return;
    }

    const photo = state.photos[state.index];
    const path = getPhotoPath(photo) || getPhotoPath(photo, true);
    state.image.src = path;
    state.image.alt = `Photo ${state.index + 1}`;
    state.counter.textContent = `Photo ${state.index + 1} of ${state.photos.length}`;
}

// Moves the lightbox selection in either direction, wrapping at both ends.
function moveLightbox(direction)
{
    if (!activeLightbox)
    {
        return;
    }

    const total = activeLightbox.photos.length;
    activeLightbox.index = (activeLightbox.index + direction + total) % total;
    renderLightboxPhoto();
}

// Handles Escape and arrow keys while the photo viewer is open.
function handleLightboxKeydown(event)
{
    if (!activeLightbox)
    {
        return;
    }

    if (event.key === 'Escape')
    {
        event.preventDefault();
        closeLightbox();
        return;
    }

    if (event.key === 'ArrowLeft')
    {
        event.preventDefault();
        moveLightbox(-1);
        return;
    }

    if (event.key === 'ArrowRight')
    {
        event.preventDefault();
        moveLightbox(1);
        return;
    }

    if (event.key === 'Tab')
    {
        keepFocusInside(event);
    }
}

// Keeps keyboard focus within the modal while it is open.
function keepFocusInside(event)
{
    const state = activeLightbox;
    const controls = Array.from(state.overlay.querySelectorAll('button:not(:disabled)'));
    const first = controls[0];
    const last = controls[controls.length - 1];

    if (event.shiftKey && document.activeElement === first)
    {
        event.preventDefault();
        last.focus();
        return;
    }

    if (!event.shiftKey && document.activeElement === last)
    {
        event.preventDefault();
        first.focus();
    }
}

// Stores the pointer start coordinate for horizontal swipe detection.
function rememberPointerStart(event)
{
    if (event.pointerType === 'touch')
    {
        activeLightbox.pointerStart = {
            x: event.clientX,
            y: event.clientY
        };
    }
}

// Changes photos after a clear horizontal swipe on a touch device.
function handlePointerEnd(event)
{
    if (!activeLightbox || !activeLightbox.pointerStart || event.pointerType !== 'touch')
    {
        clearPointerStart();
        return;
    }

    const differenceX = event.clientX - activeLightbox.pointerStart.x;
    const differenceY = event.clientY - activeLightbox.pointerStart.y;
    clearPointerStart();

    if (Math.abs(differenceX) < 55 || Math.abs(differenceX) < Math.abs(differenceY))
    {
        return;
    }

    moveLightbox(differenceX > 0 ? -1 : 1);
}

// Clears the saved swipe coordinate.
function clearPointerStart()
{
    if (activeLightbox)
    {
        activeLightbox.pointerStart = null;
    }
}

// Downloads the currently displayed full-size photo.
async function downloadCurrentPhoto()
{
    if (!activeLightbox || typeof activeLightbox.onDownload !== 'function')
    {
        return;
    }

    const button = activeLightbox.overlay.querySelector('.lightbox-download');
    button.disabled = true;

    try
    {
        await activeLightbox.onDownload(activeLightbox.photos[activeLightbox.index]);
    }
    catch (error)
    {
        console.error('Unable to download the current photo.', error);

        if (typeof activeLightbox?.onDownloadError === 'function')
        {
            activeLightbox.onDownloadError(error);
        }
        else if (activeLightbox)
        {
            activeLightbox.counter.textContent = 'Photo download failed. Please try again.';
        }
    }
    finally
    {
        if (button.isConnected)
        {
            button.disabled = false;
        }
    }
}
