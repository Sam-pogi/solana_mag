const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

// Checks the declared image type against its file signature.
export async function validateImageFile(file)
{
    if (!IMAGE_TYPES.has(file.type))
    {
        return {
            valid: false,
            message: `${file.name}: choose a JPG, PNG, or WebP image.`
        };
    }

    const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const jpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    const png = header[0] === 0x89 &&
        header[1] === 0x50 &&
        header[2] === 0x4e &&
        header[3] === 0x47;
    const webp = String.fromCharCode(...header.slice(0, 4)) === 'RIFF' &&
        String.fromCharCode(...header.slice(8, 12)) === 'WEBP';
    const matchesMime =
        (file.type === 'image/jpeg' && jpeg) ||
        (file.type === 'image/png' && png) ||
        (file.type === 'image/webp' && webp);

    if (!matchesMime)
    {
        return {
            valid: false,
            message: `${file.name}: the file contents do not match a supported image type.`
        };
    }

    return {
        valid: true,
        message: ''
    };
}

// Applies image orientation and creates a 1600-pixel JPEG and 400-pixel thumbnail.
export async function resizeImage(file, maxSide = 1600, quality = 0.85)
{
    let bitmap;

    try
    {
        bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    }
    catch
    {
        bitmap = await loadImageBitmapFallback(file);
    }

    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { alpha: false });

    if (!context)
    {
        throw new Error('Your browser could not prepare this image.');
    }

    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await canvasToBlob(canvas, quality);
    const thumbnailScale = Math.min(1, 400 / Math.max(width, height));
    const thumbnailCanvas = document.createElement('canvas');
    thumbnailCanvas.width = Math.max(1, Math.round(width * thumbnailScale));
    thumbnailCanvas.height = Math.max(1, Math.round(height * thumbnailScale));
    const thumbnailContext = thumbnailCanvas.getContext('2d', { alpha: false });

    if (!thumbnailContext)
    {
        bitmap.close?.();
        throw new Error('Your browser could not prepare the photo thumbnail.');
    }

    thumbnailContext.drawImage(bitmap, 0, 0, thumbnailCanvas.width, thumbnailCanvas.height);
    bitmap.close?.();

    return {
        blob,
        thumbnail: await canvasToBlob(thumbnailCanvas, quality),
        w: width,
        h: height
    };
}

// Converts a canvas to a JPEG blob.
// Converts a canvas to a JPEG blob.
function canvasToBlob(canvas, quality)
{
    return new Promise((resolve, reject) =>
    {
        canvas.toBlob((blob) =>
        {
            if (!blob)
            {
                reject(new Error('Could not resize this image.'));
                return;
            }

            resolve(blob);
        }, 'image/jpeg', quality);
    });
}

// Loads an image when createImageBitmap is unavailable or rejects the file.
function loadImageBitmapFallback(file)
{
    return new Promise((resolve, reject) =>
    {
        const url = URL.createObjectURL(file);
        const image = new Image();
        image.onload = () =>
        {
            URL.revokeObjectURL(url);
            resolve(image);
        };
        image.onerror = () =>
        {
            URL.revokeObjectURL(url);
            reject(new Error(`Could not open ${file.name} as an image.`));
        };
        image.src = url;
    });
}

// Creates a temporary object URL for a photo preview.
export function createPreviewUrl(file)
{
    return URL.createObjectURL(file);
}

// Releases a temporary object URL.
export function revokePreviewUrl(url)
{
    if (url && url.startsWith('blob:'))
    {
        URL.revokeObjectURL(url);
    }
}
