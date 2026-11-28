import { getAllData, getMeta, markBackupCompleted, replaceAllData } from './db.js';
import { validateImageFile } from './images.js';

// Returns the last completed backup time.
export async function getBackupStatus()
{
    return getMeta('lastBackupAt');
}

// Creates a complete ZIP backup of local data, full photos, thumbnails, and banner.
export async function downloadFullBackup()
{
    if (!window.JSZip)
    {
        throw new Error('The local JSZip library did not load. Reload the admin page and try again.');
    }

    const data = await getAllData();
    const zip = new window.JSZip();
    const settings = { ...data.settings };
    const bannerPath = settings.banner instanceof Blob ? 'images/banner.jpg' : null;
    delete settings.banner;
    const photos = data.photos.map((photo) => ({
        id: photo.id,
        recordId: photo.recordId,
        sort: photo.sort,
        w: photo.w,
        h: photo.h,
        file: `photos/${photo.recordId}/${photo.id}.jpg`,
        thumb: `photos/${photo.recordId}/${photo.id}_t.jpg`
    }));
    const backup = {
        version: 1,
        created_at: new Date().toISOString(),
        settings: {
            ...settings,
            banner: bannerPath
        },
        projects: data.projects,
        records: data.records,
        photos
    };

    zip.file('backup.json', JSON.stringify(backup, null, 4));

    for (const photo of data.photos)
    {
        zip.file(`photos/${photo.recordId}/${photo.id}.jpg`, photo.blob);
        zip.file(`photos/${photo.recordId}/${photo.id}_t.jpg`, photo.thumbnail);
    }

    if (bannerPath)
    {
        zip.file(bannerPath, data.settings.banner);
    }

    const archive = await zip.generateAsync({ type: 'blob' });
    downloadBlob(archive, `solana-mag-backup-${new Date().toISOString().slice(0, 10)}.zip`);
    await markBackupCompleted(backup.created_at);
    return {
        records: data.records.length,
        photos: data.photos.length
    };
}

// Validates and atomically restores a complete backup archive.
export async function restoreFullBackup(file)
{
    if (!window.JSZip)
    {
        throw new Error('The local JSZip library did not load. Reload the admin page and try again.');
    }

    const zip = await window.JSZip.loadAsync(file);
    const manifestFile = zip.file('backup.json');

    if (!manifestFile)
    {
        throw new Error('This ZIP does not contain a backup.json file.');
    }

    let manifest;

    try
    {
        manifest = JSON.parse(await manifestFile.async('string'));
    }
    catch
    {
        throw new Error('The backup manifest is not valid JSON.');
    }

    validateManifest(manifest);
    const settings = { ...manifest.settings };
    const bannerPath = settings.banner;
    settings.banner = bannerPath ? await readImage(zip, bannerPath) : null;
    const photos = [];

    for (const item of manifest.photos)
    {
        photos.push({
            id: item.id,
            recordId: item.recordId,
            sort: item.sort,
            w: item.w,
            h: item.h,
            blob: await readImage(zip, item.file),
            thumbnail: await readImage(zip, item.thumb)
        });
    }

    await replaceAllData({
        settings,
        projects: manifest.projects,
        records: manifest.records,
        photos
    });
    await markBackupCompleted(manifest.created_at);
    return {
        records: manifest.records.length,
        photos: manifest.photos.length
    };
}

// Checks the backup structure and all record/photo relationships before restore.
function validateManifest(manifest)
{
    if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.projects) ||
        !Array.isArray(manifest.records) || !Array.isArray(manifest.photos) ||
        !manifest.settings || typeof manifest.settings !== 'object')
    {
        throw new Error('The backup format is incomplete or unsupported.');
    }

    if (!Number.isFinite(Date.parse(manifest.created_at)))
    {
        throw new Error('The backup timestamp is invalid.');
    }

    const projectSlugs = new Set(manifest.projects.map((project) => project.slug));
    const expectedSlugs = ['safe', 'safer', 'd-kaps', 'e-tugis', 'i-patrol'];

    if (projectSlugs.size !== expectedSlugs.length ||
        expectedSlugs.some((slug) => !projectSlugs.has(slug)))
    {
        throw new Error('The backup must contain all five supported projects.');
    }

    for (const project of manifest.projects)
    {
        if (typeof project.name !== 'string' || typeof project.unit_label !== 'string' ||
            !Number.isInteger(project.target) || project.target < 1 ||
            (project.manual_value !== null &&
                (!Number.isInteger(project.manual_value) || project.manual_value < 0)))
        {
            throw new Error('The backup contains an invalid project setting.');
        }
    }

    for (const key of ['mission', 'vision', 'title', 'public_url'])
    {
        if (typeof manifest.settings[key] !== 'string')
        {
            throw new Error(`The backup setting ${key} is invalid.`);
        }
    }

    const recordIds = new Set();

    for (const record of manifest.records)
    {
        if (!record || !isSafeId(record.id) || recordIds.has(record.id) ||
            !projectSlugs.has(record.project) || typeof record.date !== 'string' ||
            !record.date || typeof record.activity_type !== 'string' ||
            !record.activity_type.trim() || typeof record.location !== 'string' ||
            !record.location.trim() ||
            typeof record.remarks !== 'string' ||
            !Number.isFinite(Date.parse(record.created_at)) ||
            !Number.isFinite(Date.parse(record.updated_at)))
        {
            throw new Error('The backup contains an invalid or duplicate record.');
        }

        recordIds.add(record.id);
    }

    const counts = new Map();
    const photoIds = new Set();
    const sortsByRecord = new Map();

    for (const photo of manifest.photos)
    {
        if (!isSafeId(photo.id) || !recordIds.has(photo.recordId) ||
            photoIds.has(photo.id) || !Number.isInteger(photo.sort) ||
            photo.sort < 0 || !Number.isFinite(photo.w) || !Number.isFinite(photo.h) ||
            photo.file !== `photos/${photo.recordId}/${photo.id}.jpg` ||
            photo.thumb !== `photos/${photo.recordId}/${photo.id}_t.jpg`)
        {
            throw new Error('The backup contains an invalid photo entry.');
        }

        photoIds.add(photo.id);
        counts.set(photo.recordId, (counts.get(photo.recordId) || 0) + 1);
        const sorts = sortsByRecord.get(photo.recordId) || new Set();
        sorts.add(photo.sort);
        sortsByRecord.set(photo.recordId, sorts);
    }

    for (const recordId of recordIds)
    {
        const count = counts.get(recordId) || 0;
        const sorts = [...(sortsByRecord.get(recordId) || [])].sort((first, second) => first - second);

        if (count < 1 || count > 10 ||
            sorts.some((sort, index) => sort !== index))
        {
            throw new Error('Every backup record must contain 1–10 photos in a unique order.');
        }
    }

    if (manifest.settings.banner &&
        manifest.settings.banner !== 'images/banner.jpg')
    {
        throw new Error('The backup banner path is invalid.');
    }
}

// Accepts only UUID identifiers before using them in archive paths.
function isSafeId(value)
{
    return typeof value === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

// Reads and validates one JPEG entry from the backup.
async function readImage(zip, path)
{
    const entry = zip.file(path);

    if (!entry)
    {
        throw new Error(`The backup is missing ${path}.`);
    }

    const blob = await entry.async('blob');
    const file = new File([blob], path.split('/').pop(), { type: 'image/jpeg' });
    const result = await validateImageFile(file);

    if (!result.valid)
    {
        throw new Error(`The backup contains an invalid image at ${path}.`);
    }

    return blob;
}

// Downloads a generated blob using a temporary browser URL.
function downloadBlob(blob, filename)
{
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
