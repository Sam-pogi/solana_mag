const DATA_URL = new URL('../../data/records.json', import.meta.url);

// Loads and indexes the exported public data without using a cached response.
export async function loadPublicData()
{
    const response = await fetch(DATA_URL, {
        cache: 'no-cache'
    });

    if (!response.ok)
    {
        throw new Error(`The public data request failed with status ${response.status}.`);
    }

    const document = await response.json();

    if (!document || !Array.isArray(document.projects) || !Array.isArray(document.records))
    {
        throw new Error('The public data file does not have the expected format.');
    }

    return indexPublicData(document);
}

// Builds project and record indexes plus a searchable lowercase string per record.
function indexPublicData(document)
{
    const projects = document.projects.map((project) =>
    {
        const recordCount = document.records.filter((record) =>
            record.project === project.slug).length;

        return {
            ...project,
            value: project.manual_value === null || project.manual_value === undefined
                ? recordCount
                : Number(project.manual_value)
        };
    });
    const projectsBySlug = new Map(projects.map((project) =>
        [project.slug, project]));
    const recordsById = new Map();
    const recordsByProject = new Map(projects.map((project) =>
        [project.slug, []]));
    const searchById = new Map();

    for (const record of document.records)
    {
        if (!record || typeof record.id !== 'string' ||
            typeof record.project !== 'string' ||
            !projectsBySlug.has(record.project))
        {
            continue;
        }

        const indexedRecord = {
            ...record,
            photos: Array.isArray(record.photos) ? record.photos : []
        };
        const searchText = [
            record.activity_type,
            record.location,
            record.date,
            record.remarks
        ].map((value) => String(value || '')).join(' ').toLocaleLowerCase('en');

        recordsById.set(record.id, indexedRecord);
        recordsByProject.get(record.project).push(indexedRecord);
        searchById.set(record.id, searchText);
    }

    for (const records of recordsByProject.values())
    {
        records.sort(compareNewestFirst);
    }

    const records = Array.from(recordsById.values()).sort(compareNewestFirst);

    return {
        document,
        projects,
        projectsBySlug,
        records,
        recordsById,
        recordsByProject,
        searchById
    };
}

// Orders records by activity date and then creation time, newest first.
export function compareNewestFirst(first, second)
{
    const dateOrder = String(second.date || '').localeCompare(String(first.date || ''));

    if (dateOrder !== 0)
    {
        return dateOrder;
    }

    return String(second.created_at || '').localeCompare(String(first.created_at || ''));
}

// Finds records whose indexed fields contain every search term.
export function searchRecords(data, query, records = data.records)
{
    const terms = String(query || '')
        .trim()
        .toLocaleLowerCase('en')
        .split(/\s+/)
        .filter(Boolean);

    if (!terms.length)
    {
        return records.slice();
    }

    return records.filter((record) =>
    {
        const searchText = data.searchById.get(record.id) || '';
        return terms.every((term) => searchText.includes(term));
    });
}

// Returns the safe static image path for an exported record photo.
export function getPhotoPath(photo, thumbnail = false)
{
    if (!photo || typeof photo !== 'object')
    {
        return '';
    }

    const path = thumbnail ? photo.thumb : photo.file;

    if (typeof path !== 'string' ||
        !/^images\/[0-9a-f-]{36}\/[0-9a-f-]{36}(?:_t)?\.jpg$/i.test(path))
    {
        return '';
    }

    return `./${path}`;
}

// Returns the exported banner path only when it matches the supported location.
export function getBannerPath(site)
{
    if (!site || site.banner !== 'images/banner.jpg')
    {
        return '';
    }

    return './images/banner.jpg';
}
