import { getGithubSettings, markPublished } from './db.js';
import { buildPublicExport } from './export.js';

const API_ROOT = 'https://api.github.com';
const API_HEADERS = {
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28'
};
const MAX_CONCURRENCY = 4;

// Checks repository and branch access without exposing the saved token.
export async function testGithubConnection(settings)
{
    validateConnectionSettings(settings);

    if (!settings.token)
    {
        throw new Error('Enter and save a GitHub token in Settings before testing the connection.');
    }

    await githubRequest(settings, repositoryUrl(settings));
    await githubRequest(
        settings,
        `${repositoryUrl(settings)}/branches/${encodeURIComponent(settings.branch)}`
    );

    return 'Connection successful. The repository and branch are accessible.';
}

// Builds a validated export, compares Git blob hashes, and publishes one commit.
export async function publishToGithub(onProgress = () => {})
{
    const settings = await getGithubSettings();
    validateConnectionSettings(settings);

    if (!settings.token)
    {
        throw new Error('Save a GitHub token in Settings before publishing.');
    }

    if (!navigator.onLine)
    {
        throw new Error('You are offline. The publish will run when the connection returns if Auto-publish is on.');
    }

    const exported = await buildPublicExport();
    const desiredFiles = createDesiredFiles(exported, settings);

    for (let attempt = 0; attempt < 2; attempt += 1)
    {
        const branch = await getBranchState(settings);
        const currentFiles = await getCurrentFiles(settings, branch.treeSha);
        const changes = await compareFiles(
            settings,
            desiredFiles,
            currentFiles
        );

        if (!changes.entries.length)
        {
            const publishedAt = new Date().toISOString();
            await markPublished(publishedAt);
            return {
                upToDate: true,
                publicUrl: exported.publicUrl,
                changedBytes: 0
            };
        }

        const uploaded = await createBlobs(
            settings,
            changes.uploads,
            onProgress
        );
        const treeEntries = [
            ...uploaded,
            ...changes.deletions.map((path) => ({
                path,
                mode: '100644',
                type: 'blob',
                sha: null
            }))
        ];
        const tree = await githubRequest(
            settings,
            `${repositoryUrl(settings)}/git/trees`,
            {
                method: 'POST',
                body: JSON.stringify({
                    base_tree: branch.treeSha,
                    tree: treeEntries
                })
            }
        );
        const date = new Date();
        const commit = await githubRequest(
            settings,
            `${repositoryUrl(settings)}/git/commits`,
            {
                method: 'POST',
                body: JSON.stringify({
                    message: `Publish: ${date.toISOString().slice(0, 10)} (${changes.added} added, ${changes.updated} updated, ${changes.removed} removed)`,
                    tree: tree.sha,
                    parents: [branch.commitSha]
                })
            }
        );
        const updateResult = await updateBranchRef(settings, commit.sha);

        if (updateResult === 'retry' && attempt === 0)
        {
            continue;
        }

        const publishedAt = new Date().toISOString();
        await markPublished(publishedAt);
        return {
            upToDate: false,
            commitUrl: commit.html_url,
            publicUrl: exported.publicUrl,
            added: changes.added,
            updated: changes.updated,
            removed: changes.removed,
            changedBytes: changes.changedBytes
        };
    }

    throw new Error('The branch changed during publishing. Retry the publish.');
}

// Returns the total generated-file size and files that exceed publishing guidance.
export async function getPublishEstimate()
{
    const settings = await getGithubSettings();
    validateConnectionSettings(settings);
    const exported = await buildPublicExport();
    const desiredFiles = createDesiredFiles(exported, settings);
    const totalBytes = desiredFiles.reduce((total, file) => total + file.blob.size, 0);
    const oversizedFiles = desiredFiles
        .filter((file) => file.blob.size > 20 * 1024 * 1024)
        .map((file) => ({
            path: file.path,
            size: file.blob.size
        }));

    return {
        totalBytes,
        oversizedFiles,
        publicUrl: exported.publicUrl
    };
}

// Validates required GitHub connection values and safe repository path inputs.
function validateConnectionSettings(settings)
{
    if (!settings || !settings.owner || !settings.repository || !settings.branch ||
        !settings.siteFolder)
    {
        throw new Error('Enter the GitHub owner, repository, branch, and site folder in Settings.');
    }

    if (/[\\/\s]/.test(settings.owner) || /[\\/\s]/.test(settings.repository))
    {
        throw new Error('GitHub owner and repository must each be a single name.');
    }

    const folderParts = settings.siteFolder.split('/');

    if (settings.siteFolder.startsWith('/') || settings.siteFolder.includes('\\') ||
        folderParts.some((part) => !/^[A-Za-z0-9._-]+$/.test(part) || part === '.' || part === '..'))
    {
        throw new Error('The site folder must be a safe repository-relative path.');
    }
}

// Returns the REST API URL for the configured repository.
function repositoryUrl(settings)
{
    return `${API_ROOT}/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(settings.repository)}`;
}

// Calls only GitHub's API host and converts common API failures into clear messages.
async function githubRequest(settings, url, options = {})
{
    let response;

    try
    {
        response = await fetch(url, {
            ...options,
            headers: {
                ...API_HEADERS,
                ...(options.headers || {}),
                Authorization: `Bearer ${settings.token}`
            }
        });
    }
    catch
    {
        if (!navigator.onLine)
        {
            throw new Error('You are offline. Reconnect to publish.');
        }

        throw new Error('Could not reach GitHub. Check your internet connection and try again.');
    }

    if (!response.ok)
    {
        throw await createGithubError(response);
    }

    if (response.status === 204)
    {
        return null;
    }

    return response.json();
}

// Creates a user-safe message for authentication, permission, and GitHub API errors.
async function createGithubError(response)
{
    const remaining = response.headers.get('X-RateLimit-Remaining');
    const reset = response.headers.get('X-RateLimit-Reset');
    let branchConflict = response.status === 409;

    if (response.status === 422)
    {
        try
        {
            const body = await response.clone().json();
            branchConflict = /fast.forward|reference.*(?:updated|moved)|branch.*(?:changed|moved)/i.test(
                String(body.message || '')
            );
        }
        catch
        {
            branchConflict = false;
        }
    }

    let message = `GitHub returned an unexpected error (${response.status}). Try again.`;

    if (response.status === 401)
    {
        message = 'GitHub rejected the token. It may be invalid or expired.';
    }
    else if (response.status === 403 &&
        (remaining === '0' || response.headers.has('Retry-After')))
    {
        const retryAfter = response.headers.get('Retry-After');
        const resetAt = reset ? new Date(Number(reset) * 1000).toLocaleTimeString('en') : '';
        const wait = retryAfter
            ? ` Retry after ${retryAfter} seconds.`
            : resetAt ? ` Rate limit resets at ${resetAt}.` : '';
        message = `GitHub rate limit reached.${wait}`;
    }
    else if (response.status === 403)
    {
        message = 'GitHub denied access. Check that the token has Contents: Read and write permission for this repository.';
    }
    else if (response.status === 404)
    {
        message = 'GitHub could not find the repository or branch. Check the owner, repository, and branch names.';
    }
    else if (response.status === 409)
    {
        message = 'The GitHub branch changed during publishing. Retry the publish.';
    }
    else if (response.status === 422)
    {
        message = branchConflict
            ? 'The GitHub branch changed during publishing. Retry the publish.'
            : 'GitHub rejected the publish request. Check branch protection and repository permissions.';
    }
    else if (response.status === 429)
    {
        const retryAfter = response.headers.get('Retry-After');
        message = `GitHub rate limit reached.${retryAfter ? ` Retry after ${retryAfter} seconds.` : ''}`;
    }

    return new GithubRequestError(response, message, branchConflict);
}

// Creates the complete desired set of public files under the configured site folder.
function createDesiredFiles(exported, settings)
{
    const json = new Blob([JSON.stringify(exported.document, null, 4)], {
        type: 'application/json;charset=utf-8'
    });
    const files = [
        {
            path: `${settings.siteFolder}/data/records.json`,
            blob: json,
            encoding: 'utf-8'
        },
        ...exported.files.map((file) => ({
            path: `${settings.siteFolder}/${file.path}`,
            blob: file.blob,
            encoding: file.blob.type.startsWith('text/') ? 'utf-8' : 'base64'
        }))
    ];

    for (const file of files)
    {
        if (!isManagedPath(file.path, settings.siteFolder))
        {
            throw new Error('The generated export contains a file outside the allowed publishing folders.');
        }
    }

    return files;
}

// Restricts managed paths to records.json, generated images, and record share pages.
function isManagedPath(path, siteFolder)
{
    const prefix = `${siteFolder}/`;
    const relative = path.startsWith(prefix) ? path.slice(prefix.length) : '';

    return relative === 'data/records.json' ||
        relative.startsWith('images/') ||
        relative.startsWith('r/');
}

// Reads the current branch head and tree used as the new commit's parent.
async function getBranchState(settings)
{
    const ref = await githubRequest(
        settings,
        `${repositoryUrl(settings)}/git/ref/heads/${encodeURIComponent(settings.branch)}`
    );
    const commit = await githubRequest(
        settings,
        `${repositoryUrl(settings)}/git/commits/${encodeURIComponent(ref.object.sha)}`
    );

    return {
        commitSha: ref.object.sha,
        treeSha: commit.tree.sha
    };
}

// Reads the recursive repository tree and refuses unsafe deletion on truncated results.
async function getCurrentFiles(settings, treeSha)
{
    const tree = await githubRequest(
        settings,
        `${repositoryUrl(settings)}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`
    );

    if (tree.truncated)
    {
        throw new Error('GitHub returned an incomplete repository tree. No files were changed; try again.');
    }

    return new Map(tree.tree
        .filter((entry) => entry.type === 'blob')
        .map((entry) => [entry.path, entry]));
}

// Detects changed files by Git blob SHA and finds obsolete files only in managed paths.
async function compareFiles(settings, desiredFiles, currentFiles)
{
    const desiredByPath = new Map(desiredFiles.map((file) => [file.path, file]));
    const uploads = [];
    const entries = [];
    let added = 0;
    let updated = 0;
    let changedBytes = 0;

    for (const file of desiredFiles)
    {
        const sha = await gitBlobSha(file.blob);
        const current = currentFiles.get(file.path);

        if (current && current.sha === sha)
        {
            continue;
        }

        if (current && file.path.endsWith('/data/records.json') &&
            await recordsEqualExceptGeneratedAt(settings, current.sha, file.blob))
        {
            continue;
        }

        uploads.push(file);
        entries.push(file.path);
        changedBytes += file.blob.size;

        if (current)
        {
            updated += 1;
        }
        else
        {
            added += 1;
        }
    }

    const deletions = [...currentFiles.keys()].filter((path) =>
        isManagedPath(path, settings.siteFolder) &&
        !path.endsWith('/.gitkeep') &&
        !desiredByPath.has(path));

    for (const path of deletions)
    {
        entries.push(path);
    }

    return {
        uploads,
        deletions,
        entries,
        added,
        updated,
        removed: deletions.length,
        changedBytes
    };
}

// Checks records.json while ignoring its generated timestamp to avoid no-op commits.
async function recordsEqualExceptGeneratedAt(settings, sha, generatedBlob)
{
    const currentBlob = await githubRequest(
        settings,
        `${repositoryUrl(settings)}/git/blobs/${encodeURIComponent(sha)}`
    );
    const currentDocument = JSON.parse(decodeBase64(currentBlob.content));
    const nextDocument = JSON.parse(await generatedBlob.text());
    delete currentDocument.generated_at;
    delete nextDocument.generated_at;

    return JSON.stringify(currentDocument) === JSON.stringify(nextDocument);
}

// Creates GitHub blobs with at most four concurrent requests and reports progress.
async function createBlobs(settings, files, onProgress)
{
    if (!files.length)
    {
        onProgress(0, 0);
        return [];
    }

    let completed = 0;
    const entries = await mapWithConcurrency(files, MAX_CONCURRENCY, async (file) =>
    {
        const content = file.encoding === 'utf-8'
            ? await file.blob.text()
            : await blobToBase64(file.blob);
        const blob = await githubRequest(
            settings,
            `${repositoryUrl(settings)}/git/blobs`,
            {
                method: 'POST',
                body: JSON.stringify({
                    content,
                    encoding: file.encoding
                })
            }
        );
        completed += 1;
        onProgress(completed, files.length);

        return {
            path: file.path,
            mode: '100644',
            type: 'blob',
            sha: blob.sha
        };
    });

    return entries;
}

// Updates a branch reference and requests one full retry if the branch moved.
async function updateBranchRef(settings, commitSha)
{
    try
    {
        await githubRequest(
            settings,
            `${repositoryUrl(settings)}/git/refs/heads/${encodeURIComponent(settings.branch)}`,
            {
                method: 'PATCH',
                body: JSON.stringify({
                    sha: commitSha,
                    force: false
                })
            }
        );
        return 'updated';
    }
    catch (error)
    {
        if (error instanceof GithubRequestError &&
            [409, 422].includes(error.status) && error.branchConflict)
        {
            return 'retry';
        }

        throw error;
    }
}

// Converts a Blob to bytes and computes the Git-compatible SHA-1 blob identifier.
async function gitBlobSha(blob)
{
    const content = new Uint8Array(await blob.arrayBuffer());
    const header = new TextEncoder().encode(`blob ${content.length}\0`);
    const combined = new Uint8Array(header.length + content.length);
    combined.set(header);
    combined.set(content, header.length);
    const digest = await crypto.subtle.digest('SHA-1', combined);

    return Array.from(new Uint8Array(digest))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
}

// Encodes binary file data as base64 without spreading large arrays onto the stack.
async function blobToBase64(blob)
{
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    const chunkSize = 0x8000;

    for (let offset = 0; offset < bytes.length; offset += chunkSize)
    {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }

    return btoa(binary);
}

// Decodes GitHub's base64 blob response into UTF-8 text.
function decodeBase64(value)
{
    const binary = atob(value.replace(/\s/g, ''));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));

    return new TextDecoder().decode(bytes);
}

// Runs bounded asynchronous work while preserving the original result order.
async function mapWithConcurrency(items, limit, mapper)
{
    const results = new Array(items.length);
    let nextIndex = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () =>
    {
        while (nextIndex < items.length)
        {
            const index = nextIndex;
            nextIndex += 1;
            results[index] = await mapper(items[index], index);
        }
    });

    await Promise.all(workers);
    return results;
}

// API errors retain their status only for safe ref-update conflict handling.
class GithubRequestError extends Error
{
    constructor(response, message, branchConflict)
    {
        super(message);
        this.status = response.status;
        this.branchConflict = branchConflict;
    }
}
