import { getAllData, getMeta, getUnpublishedCount, markExported } from './db.js';
import { escapeHTML } from '../../../site/assets/js/shared/escape.js';

// Validates public settings, required record fields, and photo counts.
export function validateExportData(data)
{
    const publicUrl = normalizePublicUrl(data.settings.public_url);
    const recordIds = new Set(data.records.map((record) => record.id));
    const projectSlugs = new Set(data.projects.map((project) => project.slug));
    const expectedSlugs = ['safe', 'safer', 'd-kaps', 'e-tugis', 'i-patrol'];

    if (!publicUrl)
    {
        throw new Error('Set the Public site URL before exporting.');
    }

    if (projectSlugs.size !== expectedSlugs.length ||
        expectedSlugs.some((slug) => !projectSlugs.has(slug)) ||
        recordIds.size !== data.records.length)
    {
        throw new Error('The local database must contain all five supported projects.');
    }

    for (const key of ['mission', 'vision', 'title'])
    {
        if (typeof data.settings[key] !== 'string')
        {
            throw new Error(`The public site setting ${key} is invalid.`);
        }
    }

    for (const project of data.projects)
    {
        if (!Number.isInteger(project.target) || project.target < 1 ||
            (project.manual_value !== null &&
                (!Number.isInteger(project.manual_value) || project.manual_value < 0)))
        {
            throw new Error(`Project ${project.slug} has an invalid target or manual value.`);
        }
    }

    if (data.settings.banner !== null && !(data.settings.banner instanceof Blob))
    {
        throw new Error('The saved banner image is not valid. Choose it again in Settings.');
    }

    for (const record of data.records)
    {
        const photos = data.photos.filter((photo) => photo.recordId === record.id);

        if (!isSafeId(record.id) || !projectSlugs.has(record.project) ||
            typeof record.date !== 'string' || !record.date ||
            typeof record.activity_type !== 'string' || !record.activity_type.trim() ||
            typeof record.location !== 'string' || !record.location.trim() ||
            typeof record.remarks !== 'string')
        {
            throw new Error(`Record ${record.id} is missing a required field.`);
        }

        if (photos.length < 1 || photos.length > 10)
        {
            throw new Error(`Record ${record.id} must have between 1 and 10 photos before export.`);
        }
    }

    const photoIds = new Set();

    for (const photo of data.photos)
    {
        if (!isSafeId(photo.id) || photoIds.has(photo.id) ||
            !(photo.blob instanceof Blob) || !(photo.thumbnail instanceof Blob) ||
            !Number.isFinite(photo.w) || photo.w < 1 ||
            !Number.isFinite(photo.h) || photo.h < 1)
        {
            throw new Error('The local database contains an invalid photo. Remove and add the affected photo again.');
        }

        photoIds.add(photo.id);
    }

    if (data.photos.some((photo) => !recordIds.has(photo.recordId)))
    {
        throw new Error('The local database contains photos that are not attached to a record. Restore from a valid backup or contact support.');
    }

    return publicUrl;
}

// Restricts generated record and photo paths to UUID file names.
function isSafeId(value)
{
    return typeof value === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

// Returns the last export time and the number of local changes awaiting publishing.
export async function getExportStatus()
{
    const [lastExportAt, unpublishedCount] = await Promise.all([
        getMeta('lastExportAt'),
        getUnpublishedCount()
    ]);

    return { lastExportAt, unpublishedCount };
}

// Builds the exact public JSON model and its stable image and share-page files.
export async function buildPublicExport()
{
    const data = await getAllData();
    const publicUrl = validateExportData(data);
    const photosByRecord = new Map();
    const files = [];

    for (const photo of data.photos)
    {
        const photos = photosByRecord.get(photo.recordId) || [];
        photos.push(photo);
        photosByRecord.set(photo.recordId, photos);
    }

    for (const photo of data.photos)
    {
        files.push({
            path: `images/${photo.recordId}/${photo.id}.jpg`,
            blob: photo.blob
        });
        files.push({
            path: `images/${photo.recordId}/${photo.id}_t.jpg`,
            blob: photo.thumbnail
        });
    }

    let bannerPath = null;

    if (data.settings.banner instanceof Blob)
    {
        bannerPath = 'images/banner.jpg';
        files.push({ path: bannerPath, blob: data.settings.banner });
    }

    const projects = data.projects.map((project) => ({
        slug: project.slug,
        name: project.name,
        unit_label: project.unit_label,
        target: project.target,
        manual_value: project.manual_value
    }));
    const records = data.records
        .slice()
        .sort((first, second) =>
            first.date.localeCompare(second.date) ||
            first.created_at.localeCompare(second.created_at))
        .map((record) =>
        {
            const photos = (photosByRecord.get(record.id) || [])
                .slice()
                .sort((first, second) => first.sort - second.sort)
                .map((photo) =>
                {
                    const basePath = `images/${photo.recordId}/${photo.id}`;
                    return {
                        id: photo.id,
                        file: `${basePath}.jpg`,
                        thumb: `${basePath}_t.jpg`,
                        w: photo.w,
                        h: photo.h
                    };
                });

            const coverUrl = `${publicUrl}/${photos[0].file}`;
            files.push({
                path: `r/${record.id}.html`,
                blob: new Blob([createSharePage(record, coverUrl, publicUrl)], {
                    type: 'text/html;charset=utf-8'
                })
            });

            return {
                id: record.id,
                project: record.project,
                date: record.date,
                activity_type: record.activity_type,
                location: record.location,
                remarks: record.remarks,
                created_at: record.created_at,
                updated_at: record.updated_at,
                photos
            };
        });
    const document = {
        version: 1,
        generated_at: new Date().toISOString(),
        site: {
            title: data.settings.title || 'Solana Municipal Advisory Group',
            mission: data.settings.mission || '',
            vision: data.settings.vision || '',
            public_url: publicUrl,
            banner: bannerPath
        },
        projects,
        records
    };

    return {
        document,
        files,
        publicUrl,
        data
    };
}

// Exports generated files into a user-selected site directory.
export async function exportToDirectory()
{
    if (!window.showDirectoryPicker)
    {
        throw new Error('Folder export needs Chrome or Edge. Use Download ZIP in this browser.');
    }

    const root = await window.showDirectoryPicker({ mode: 'readwrite' });
    const result = await buildPublicExport();
    const json = new Blob([JSON.stringify(result.document, null, 4)], {
        type: 'application/json;charset=utf-8'
    });
    const dataDirectory = await root.getDirectoryHandle('data', { create: true });
    await writeFile(dataDirectory, 'records.json', json);
    const keepImages = new Set(result.files
        .filter((file) => file.path.startsWith('images/'))
        .map((file) => file.path.slice('images/'.length)));
    const imageDirectory = await root.getDirectoryHandle('images', { create: true });

    for (const file of result.files.filter((item) => item.path.startsWith('images/')))
    {
        await writeNestedFile(imageDirectory, file.path.slice('images/'.length), file.blob);
    }

    await removeUnownedFiles(imageDirectory, '', keepImages);
    const shareDirectory = await root.getDirectoryHandle('r', { create: true });
    const keepPages = new Set(result.files
        .filter((file) => file.path.startsWith('r/'))
        .map((file) => file.path.slice(2)));

    for (const file of result.files.filter((item) => item.path.startsWith('r/')))
    {
        await writeFile(shareDirectory, file.path.slice(2), file.blob);
    }

    await removeUnownedFiles(shareDirectory, '', keepPages);
    await markExported(new Date().toISOString());
    return {
        fileCount: result.files.length + 1,
        recordCount: result.document.records.length
    };
}

// Creates a ZIP containing the public JSON, images, and share pages.
export async function downloadExportZip()
{
    if (!window.JSZip)
    {
        throw new Error('The local JSZip library did not load. Reload the admin page and try again.');
    }

    const result = await buildPublicExport();
    const zip = new window.JSZip();
    zip.file('data/records.json', JSON.stringify(result.document, null, 4));

    for (const file of result.files)
    {
        zip.file(file.path, file.blob);
    }

    const archive = await zip.generateAsync({ type: 'blob' });
    downloadBlob(archive, 'solana-mag-site-export.zip');
    await markExported(new Date().toISOString());
    return {
        fileCount: result.files.length + 1,
        recordCount: result.document.records.length
    };
}

// Normalizes and validates a public HTTP or HTTPS URL.
function normalizePublicUrl(value)
{
    try
    {
        const url = new URL(String(value || '').trim());

        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        {
            return '';
        }

        return url.href.replace(/\/+$/, '');
    }
    catch
    {
        return '';
    }
}

// Builds a static share page with social preview metadata and a public redirect.
function createSharePage(record, imageUrl, publicUrl)
{
    const title = escapeHTML(record.activity_type);
    const description = escapeHTML((record.remarks || '').slice(0, 150));
    const pageUrl = `${publicUrl}/r/${encodeURIComponent(record.id)}.html`;
    const escapedPageUrl = escapeHTML(pageUrl);
    const escapedImageUrl = escapeHTML(imageUrl);
    const redirect = `../#/record/${encodeURIComponent(record.id)}`;

    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title}</title>
    <meta name="description" content="${description}">
    <meta property="og:type" content="article">
    <meta property="og:title" content="${title}">
    <meta property="og:description" content="${description}">
    <meta property="og:url" content="${escapedPageUrl}">
    <meta property="og:image" content="${escapedImageUrl}">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${title}">
    <meta name="twitter:description" content="${description}">
    <meta name="twitter:image" content="${escapedImageUrl}">
    <meta http-equiv="refresh" content="0;url=${redirect}">
</head>
<body>
    <p><a href="${redirect}">Open this activity</a></p>
</body>
</html>`;
}

// Writes a blob to one file in a File System Access API directory.
async function writeFile(directory, name, blob)
{
    const handle = await directory.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
}

// Creates nested directories and writes a site-relative file.
async function writeNestedFile(root, relativePath, blob)
{
    const parts = relativePath.split('/');
    const fileName = parts.pop();
    let directory = root;

    for (const part of parts)
    {
        directory = await directory.getDirectoryHandle(part, { create: true });
    }

    await writeFile(directory, fileName, blob);
}

// Removes files under a generated directory that are no longer in the export.
async function removeUnownedFiles(directory, prefix, keepPaths)
{
    for await (const [name, handle] of directory.entries())
    {
        const relativePath = prefix ? `${prefix}/${name}` : name;

        if (handle.kind === 'directory')
        {
            await removeUnownedFiles(handle, relativePath, keepPaths);
            const nestedEntries = [];

            for await (const entry of handle.entries())
            {
                nestedEntries.push(entry);
            }

            if (!nestedEntries.length)
            {
                await directory.removeEntry(name);
            }
        }
        else if (name !== '.gitkeep' && !keepPaths.has(relativePath))
        {
            await directory.removeEntry(name);
        }
    }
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
