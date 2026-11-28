const DATABASE_NAME = 'solana-mag-admin';
const DATABASE_VERSION = 1;
const DEFAULT_PROJECTS = [
    { slug: 'safe', name: 'Project SAFE', unit_label: 'Activities', target: 100, manual_value: null, sort: 1 },
    { slug: 'safer', name: 'SAFER School Zone', unit_label: 'Monitored Schools', target: 100, manual_value: null, sort: 2 },
    { slug: 'd-kaps', name: 'd-KAPS', unit_label: 'Cases', target: 100, manual_value: null, sort: 3 },
    { slug: 'e-tugis', name: 'e-TUGIS', unit_label: 'Records', target: 100, manual_value: null, sort: 4 },
    { slug: 'i-patrol', name: 'i-PATROL', unit_label: 'Patrol Activities', target: 100, manual_value: null, sort: 5 }
];
const DEFAULT_SETTINGS = {
    mission: 'To promote a safe, informed, and resilient community through coordinated municipal programs.',
    vision: 'A peaceful and empowered community supported by responsive public service.',
    title: 'Solana Municipal Advisory Group',
    public_url: '',
    banner: null
};
const DEFAULT_GITHUB_SETTINGS = {
    owner: 'Sam-pogi',
    repository: 'solana_mag',
    branch: 'main',
    siteFolder: 'site',
    token: '',
    autoPublish: false
};

let databasePromise;

// Opens the versioned local database and seeds its fixed initial data.
export async function openDatabase()
{
    if (!databasePromise)
    {
        databasePromise = new Promise((resolve, reject) =>
        {
            const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

            request.onupgradeneeded = (event) =>
            {
                const db = request.result;

                if (event.oldVersion < 1)
                {
                    db.createObjectStore('meta', { keyPath: 'key' });
                    db.createObjectStore('settings', { keyPath: 'key' });
                    const projects = db.createObjectStore('projects', { keyPath: 'slug' });
                    projects.createIndex('sort', 'sort');
                    const records = db.createObjectStore('records', { keyPath: 'id' });
                    records.createIndex('project', 'project');
                    records.createIndex('date', 'date');
                    const photos = db.createObjectStore('photos', { keyPath: 'id' });
                    photos.createIndex('recordId', 'recordId');
                    photos.createIndex('recordSort', ['recordId', 'sort']);
                }
            };

            request.onsuccess = async () =>
            {
                try
                {
                    const db = request.result;
                    db.onversionchange = () => db.close();
                    await seedDatabase(db);
                    await requestPersistentStorage(db);
                    resolve(db);
                }
                catch (error)
                {
                    reject(error);
                }
            };
            request.onerror = () => reject(friendlyDatabaseError(request.error));
            request.onblocked = () => reject(new Error('Close other Solana MAG admin tabs to finish a database upgrade.'));
        });
    }

    return databasePromise;
}

// Adds default records and metadata without replacing existing user data.
async function seedDatabase(db)
{
    const tx = db.transaction(['meta', 'settings', 'projects'], 'readwrite');
    const meta = tx.objectStore('meta');
    const settings = tx.objectStore('settings');
    const projects = tx.objectStore('projects');

    for (const project of DEFAULT_PROJECTS)
    {
        const request = projects.get(project.slug);
        request.onsuccess = () =>
        {
            if (!request.result)
            {
                projects.put(project);
            }
        };
    }

    for (const [key, value] of Object.entries(DEFAULT_SETTINGS))
    {
        const request = settings.get(key);
        request.onsuccess = () =>
        {
            if (!request.result)
            {
                settings.put({ key, value });
            }
        };
    }

    for (const [key, value] of [
        ['lastBackupAt', null],
        ['lastExportAt', null],
        ['pendingDeletedIds', []],
        ['siteDirty', true]
    ])
    {
        const request = meta.get(key);
        request.onsuccess = () =>
        {
            if (!request.result)
            {
                meta.put({ key, value });
            }
        };
    }

    await transactionComplete(tx);
}

// Requests persistent browser storage once, on first database creation.
async function requestPersistentStorage(db)
{
    const request = db.transaction('meta', 'readonly').objectStore('meta').get('persistRequested');
    const existing = await new Promise((resolve, reject) =>
    {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(friendlyDatabaseError(request.error));
    });

    if (existing)
    {
        return;
    }

    let persisted = false;

    if (navigator.storage && navigator.storage.persist)
    {
        persisted = await navigator.storage.persist();
    }

    const tx = db.transaction('meta', 'readwrite');
    const store = tx.objectStore('meta');
    store.put({ key: 'persistRequested', value: true });
    store.put({ key: 'persistentStorageGranted', value: persisted });
    await transactionComplete(tx);
}

// Converts browser storage failures into actionable messages.
function friendlyDatabaseError(error)
{
    if (error && (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED'))
    {
        return new Error('Browser storage is full. Export a backup, remove unused photos, or free browser storage space, then try again.');
    }

    return error instanceof Error ? error : new Error('The local database operation failed.');
}

// Resolves when an IndexedDB transaction commits and rejects when it aborts.
function transactionComplete(tx)
{
    return new Promise((resolve, reject) =>
    {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(friendlyDatabaseError(tx.error));
        tx.onerror = () => reject(friendlyDatabaseError(tx.error));
    });
}

// Reads one value from an object store.
function readOne(storeName, key)
{
    return openDatabase().then((db) => new Promise((resolve, reject) =>
    {
        const request = db.transaction(storeName, 'readonly').objectStore(storeName).get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(friendlyDatabaseError(request.error));
    }));
}

// Reads all values from an object store.
function readAll(storeName)
{
    return openDatabase().then((db) => new Promise((resolve, reject) =>
    {
        const request = db.transaction(storeName, 'readonly').objectStore(storeName).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(friendlyDatabaseError(request.error));
    }));
}

// Reads a metadata value or its supplied fallback.
export async function getMeta(key, fallback = null)
{
    const row = await readOne('meta', key);
    return row ? row.value : fallback;
}

// Writes a metadata value.
export async function setMeta(key, value)
{
    const db = await openDatabase();
    const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put({ key, value });
    await transactionComplete(tx);
}

// Reads GitHub publishing settings stored only in the metadata store.
export async function getGithubSettings()
{
    const stored = await getMeta('githubPublishingSettings', {});
    return {
        ...DEFAULT_GITHUB_SETTINGS,
        ...stored
    };
}

// Saves GitHub publishing settings without marking public site data as changed.
export async function saveGithubSettings(settings)
{
    const current = await getGithubSettings();
    await setMeta('githubPublishingSettings', {
        ...current,
        ...settings
    });
}

// Marks local records and generated site data published after a GitHub commit.
export async function markPublished(publishedAt)
{
    const db = await openDatabase();
    const tx = db.transaction(['records', 'meta'], 'readwrite');
    const records = tx.objectStore('records');
    const cursorRequest = records.openCursor();

    cursorRequest.onsuccess = () =>
    {
        const cursor = cursorRequest.result;

        if (cursor)
        {
            cursor.update({
                ...cursor.value,
                published: true,
                previouslyPublished: false
            });
            cursor.continue();
        }
    };

    const meta = tx.objectStore('meta');
    meta.put({ key: 'lastPublishAt', value: publishedAt });
    meta.put({ key: 'siteDirty', value: false });
    meta.put({ key: 'pendingDeletedIds', value: [] });
    await transactionComplete(tx);
}

// Returns the fixed projects in display order.
export async function getProjects()
{
    const projects = await readAll('projects');
    return projects.sort((first, second) => first.sort - second.sort);
}

// Returns projects with their current count and accomplishment value.
export async function getProjectSummary()
{
    const [projects, records] = await Promise.all([
        getProjects(),
        readAll('records')
    ]);

    return projects.map((project) =>
    {
        const recordCount = records.filter((record) => record.project === project.slug).length;

        return {
            ...project,
            record_count: recordCount,
            value: project.manual_value === null ? recordCount : project.manual_value
        };
    });
}

// Updates targets and marks the public project data as unpublished.
export async function updateProjectTargets(updatedProjects)
{
    const db = await openDatabase();
    const tx = db.transaction(['projects', 'meta'], 'readwrite');
    const projectStore = tx.objectStore('projects');
    const metaStore = tx.objectStore('meta');

    for (const updated of updatedProjects)
    {
        const request = projectStore.get(updated.slug);
        request.onsuccess = () =>
        {
            if (!request.result)
            {
                tx.abort();
                return;
            }

            projectStore.put({
                ...request.result,
                target: updated.target,
                manual_value: updated.manual_value
            });
        };
    }

    metaStore.put({ key: 'siteDirty', value: true });
    await transactionComplete(tx);
}

// Returns all setting values keyed by setting name.
export async function getSettings()
{
    const rows = await readAll('settings');
    return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

// Saves a setting and marks exported site data as changed.
export async function saveSetting(key, value)
{
    const db = await openDatabase();
    const tx = db.transaction(['settings', 'meta'], 'readwrite');
    tx.objectStore('settings').put({ key, value });
    tx.objectStore('meta').put({ key: 'siteDirty', value: true });
    await transactionComplete(tx);
}

// Normalizes common date searches to their stored ISO date.
function normalizeActivityDateSearch(search)
{
    const trimmed = search.trim();
    const isoDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    const slashDate = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
    let year;
    let month;
    let day;

    if (isoDate)
    {
        year = Number(isoDate[1]);
        month = Number(isoDate[2]);
        day = Number(isoDate[3]);
    }
    else if (slashDate)
    {
        year = Number(slashDate[3]);
        month = Number(slashDate[1]);
        day = Number(slashDate[2]);
    }
    else
    {
        return '';
    }

    const date = new Date(Date.UTC(year, month - 1, day));
    const valid = date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day;

    return valid
        ? `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
        : '';
}

// Creates temporary browser URLs for stored photos.
function attachPhotoUrls(photos)
{
    return photos
        .sort((first, second) => first.sort - second.sort)
        .map((photo) => ({
            ...photo,
            path: '',
            url: URL.createObjectURL(photo.blob)
        }));
}

// Returns one project page of matching records and their photos.
export async function getRecordPage(projectSlug, page = 1, search = '')
{
    const [allRecords, allPhotos] = await Promise.all([
        readAll('records'),
        readAll('photos')
    ]);
    const normalizedSearch = search.trim().toLocaleLowerCase('en');
    const dateSearch = normalizeActivityDateSearch(search);
    const matches = allRecords
        .filter((record) => record.project === projectSlug)
        .filter((record) =>
        {
            if (!normalizedSearch)
            {
                return true;
            }

            return record.activity_type.toLocaleLowerCase('en').includes(normalizedSearch) ||
                record.location.toLocaleLowerCase('en').includes(normalizedSearch) ||
                record.remarks.toLocaleLowerCase('en').includes(normalizedSearch) ||
                (dateSearch && record.date === dateSearch);
        })
        .sort((first, second) =>
            second.date.localeCompare(first.date) ||
            second.created_at.localeCompare(first.created_at));
    const pageSize = 20;
    const start = (page - 1) * pageSize;
    const records = matches.slice(start, start + pageSize).map((record) =>
    {
        const photos = allPhotos.filter((photo) => photo.recordId === record.id);
        return {
            ...record,
            activity_date: record.date,
            photos: attachPhotoUrls(photos)
        };
    });

    return {
        records,
        count: records.length,
        total: matches.length,
        page,
        pageSize
    };
}

// Returns a record with its photos and the legacy activity_date field.
export async function getRecord(recordId)
{
    const [record, photos] = await Promise.all([
        readOne('records', recordId),
        readAll('photos')
    ]);

    if (!record)
    {
        throw new Error('The requested record could not be found.');
    }

    return {
        ...record,
        activity_date: record.date,
        photos: attachPhotoUrls(photos.filter((photo) => photo.recordId === recordId))
    };
}

// Returns recent unique values for an activity field.
export async function getSuggestions(field)
{
    if (!['activity_type', 'location'].includes(field))
    {
        throw new Error('Unsupported suggestion field.');
    }

    const records = await readAll('records');
    records.sort((first, second) => second.created_at.localeCompare(first.created_at));
    return [...new Set(records.map((record) => record[field]).filter(Boolean))].slice(0, 100);
}

// Saves a record and its ordered photo blobs atomically.
export async function saveRecord(recordData, photoItems, onProgress = () => {})
{
    const db = await openDatabase();
    const isNew = !recordData.id;
    const recordId = recordData.id || crypto.randomUUID();
    const now = new Date().toISOString();
    const existingRecord = isNew ? null : await readOne('records', recordId);

    if (!isNew && !existingRecord)
    {
        throw new Error('The record being edited no longer exists.');
    }

    const preparedPhotos = photoItems.map((item, index) =>
    {
        const blob = item.blob || item.fullBlob || item.file;
        const thumbnail = item.thumbnail || item.thumb || blob;

        if (!(blob instanceof Blob) || !(thumbnail instanceof Blob))
        {
            throw new Error('One or more photos are not ready to save. Remove them and add them again.');
        }

        return {
            id: item.id || crypto.randomUUID(),
            recordId,
            sort: index,
            blob,
            thumbnail,
            w: Number(item.w) || 0,
            h: Number(item.h) || 0
        };
    });
    const record = {
        id: recordId,
        project: recordData.project,
        date: recordData.activity_date || recordData.date,
        activity_type: recordData.activity_type,
        location: recordData.location,
        remarks: recordData.remarks || '',
        created_at: existingRecord ? existingRecord.created_at : now,
        updated_at: now,
        published: false,
        previouslyPublished: Boolean(
            existingRecord && (existingRecord.published || existingRecord.previouslyPublished)
        )
    };
    const tx = db.transaction(['records', 'photos', 'meta'], 'readwrite');
    const records = tx.objectStore('records');
    const photos = tx.objectStore('photos');
    const meta = tx.objectStore('meta');
    const oldPhotos = photos.index('recordId').openCursor(IDBKeyRange.only(recordId));
    oldPhotos.onsuccess = () =>
    {
        const cursor = oldPhotos.result;

        if (cursor)
        {
            cursor.delete();
            cursor.continue();
            return;
        }

        records.put(record);

        for (const photo of preparedPhotos)
        {
            photos.put(photo);
        }
    };

    const deletedIdsRequest = meta.get('pendingDeletedIds');
    deletedIdsRequest.onsuccess = () =>
    {
        const deletedIds = deletedIdsRequest.result?.value || [];
        meta.put({
            key: 'pendingDeletedIds',
            value: deletedIds.filter((id) => id !== recordId)
        });
    };
    await transactionComplete(tx);
    onProgress(1);

    return {
        record: {
            ...record,
            activity_date: record.date
        },
        cleanupWarning: ''
    };
}

// Deletes a record and its photos in one transaction.
export async function deleteRecord(recordId)
{
    const db = await openDatabase();
    const tx = db.transaction(['records', 'photos', 'meta'], 'readwrite');
    const records = tx.objectStore('records');
    const photos = tx.objectStore('photos');
    const meta = tx.objectStore('meta');
    const recordRequest = records.get(recordId);

    recordRequest.onsuccess = () =>
    {
        const record = recordRequest.result;

        if (record && (record.published || record.previouslyPublished))
        {
            const deletedRequest = meta.get('pendingDeletedIds');
            deletedRequest.onsuccess = () =>
            {
                const ids = deletedRequest.result?.value || [];
                meta.put({
                    key: 'pendingDeletedIds',
                    value: [...new Set([...ids, recordId])]
                });
            };
        }

        records.delete(recordId);
        const cursorRequest = photos.index('recordId').openCursor(IDBKeyRange.only(recordId));
        cursorRequest.onsuccess = () =>
        {
            const cursor = cursorRequest.result;

            if (cursor)
            {
                cursor.delete();
                cursor.continue();
            }
        };
    };

    await transactionComplete(tx);
}

// Returns all records and photos for validated exports and backups.
export async function getAllData()
{
    const [settings, projects, records, photos] = await Promise.all([
        getSettings(),
        getProjects(),
        readAll('records'),
        readAll('photos')
    ]);

    return { settings, projects, records, photos };
}

// Stores the local export time without marking GitHub changes as published.
export async function markExported(exportedAt)
{
    const db = await openDatabase();
    const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put({ key: 'lastExportAt', value: exportedAt });
    await transactionComplete(tx);
}

// Counts records, deleted records, and site settings that still need publishing.
export async function getUnpublishedCount()
{
    const [records, deletedIds, siteDirty] = await Promise.all([
        readAll('records'),
        getMeta('pendingDeletedIds', []),
        getMeta('siteDirty', false)
    ]);

    return records.filter((record) => !record.published).length +
        deletedIds.length +
        (siteDirty ? 1 : 0);
}

// Replaces all database data after a complete backup has been validated.
export async function replaceAllData(data)
{
    const db = await openDatabase();
    const tx = db.transaction(['settings', 'projects', 'records', 'photos', 'meta'], 'readwrite');

    for (const storeName of ['settings', 'projects', 'records', 'photos'])
    {
        tx.objectStore(storeName).clear();
    }

    for (const [key, value] of Object.entries(data.settings))
    {
        tx.objectStore('settings').put({ key, value });
    }

    for (const project of data.projects)
    {
        tx.objectStore('projects').put(project);
    }

    for (const record of data.records)
    {
        tx.objectStore('records').put(record);
    }

    for (const photo of data.photos)
    {
        tx.objectStore('photos').put(photo);
    }

    tx.objectStore('meta').put({ key: 'siteDirty', value: true });
    tx.objectStore('meta').put({ key: 'pendingDeletedIds', value: [] });
    tx.objectStore('meta').put({ key: 'lastExportAt', value: null });
    await transactionComplete(tx);
}

// Updates the previous successful backup timestamp.
export async function markBackupCompleted(backupAt)
{
    await setMeta('lastBackupAt', backupAt);
}
