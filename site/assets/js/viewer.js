import { escapeHTML } from './shared/escape.js';
import { formatDate } from './shared/format.js';
import { renderDonut } from './shared/stats.js';
import {
    getBannerPath,
    getPhotoPath,
    loadPublicData,
    searchRecords
} from './data.js';
import { openLightbox } from './lightbox.js';
import {
    downloadPhoto,
    downloadPhotosZip,
    downloadRecordPdf
} from './downloads.js';

const content = document.querySelector('#app-content');
const sidebar = document.querySelector('#sidebar');
const projectMenu = document.querySelector('#project-menu');
const dashboardToggle = document.querySelector('#dashboard-toggle');
const globalSearch = document.querySelector('#global-search');
const globalSearchInput = document.querySelector('#global-search-input');
const searchToggle = document.querySelector('#search-toggle');
const toastRegion = document.querySelector('#toast-region');
let publicData = null;
let projectVisibleCount = 12;

// Starts the public viewer and loads the exported records.
async function startViewer()
{
    connectNavigation();
    await reloadPublicData();
}

// Connects the sidebar, search controls, mobile drawer, and browser history.
function connectNavigation()
{
    dashboardToggle.addEventListener('click', toggleProjectMenu);
    document.querySelector('[data-nav="home"]').addEventListener('click', closeMobileDrawer);
    document.querySelector('#mobile-menu-button').addEventListener('click', toggleMobileDrawer);
    document.querySelector('#mobile-scrim').addEventListener('click', closeMobileDrawer);
    searchToggle.addEventListener('click', toggleGlobalSearch);
    globalSearch.addEventListener('submit', submitGlobalSearch);
    window.addEventListener('hashchange', renderRoute);
    window.addEventListener('keydown', handleDrawerKeydown);
    window.addEventListener('resize', syncSidebarInteractivity);
    syncSidebarInteractivity();
}

// Fetches fresh data, updates navigation and metadata, and shows retry on failure.
async function reloadPublicData()
{
    content.innerHTML = loadingMarkup();

    try
    {
        publicData = await loadPublicData();
        renderProjectMenu();
        updateSiteMetadata();

        if (!window.location.hash)
        {
            window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/home`);
        }

        await renderRoute();
    }
    catch (error)
    {
        console.error('Unable to load public activity data.', error);
        renderLoadError();
    }
}

// Returns the accessible placeholder shown while initial data is loading.
function loadingMarkup()
{
    return `
        <div class="loading-state" aria-label="Loading activities">
            <div class="skeleton skeleton-heading"></div>
            <div class="skeleton skeleton-line"></div>
            <div class="skeleton-grid">
                <div class="skeleton skeleton-tile"></div>
                <div class="skeleton skeleton-tile"></div>
                <div class="skeleton skeleton-tile"></div>
            </div>
        </div>
    `;
}

// Displays a friendly data-load error with a retry action.
function renderLoadError()
{
    content.innerHTML = `
        <section class="error-state" aria-labelledby="load-error-title">
            <h1 id="load-error-title">We couldn't load the activities</h1>
            <p>Please check your connection and try again.</p>
            <button class="button" id="retry-load" type="button">Retry</button>
        </section>
    `;
    content.querySelector('#retry-load').addEventListener('click', reloadPublicData);
}

// Updates the document title and social metadata from the exported site settings.
function updateSiteMetadata()
{
    const site = publicData.document.site || {};
    const title = String(site.title || 'Solana Municipal Advisory Group');
    const mission = String(site.mission || '').trim();
    const description = mission || 'Public activities and program accomplishments.';
    const publicUrl = normalizePublicUrl(site.public_url);
    const bannerPath = getBannerPath(site);

    document.title = title;
    document.querySelector('#brand-title').textContent = title;
    setMetaContent('description', description);
    setMetaContent('property:og:title', title);
    setMetaContent('property:og:description', description);
    setMetaContent('name:twitter:title', title);
    setMetaContent('name:twitter:description', description);

    if (publicUrl && bannerPath)
    {
        const bannerUrl = new URL(bannerPath.slice(2), `${publicUrl}/`).href;
        setMetaContent('property:og:image', bannerUrl);
        setMetaContent('name:twitter:image', bannerUrl);
    }
}

// Sets an existing metadata element or creates it when a value is data-driven.
function setMetaContent(selector, value)
{
    const [attribute, name] = selector.split(':');
    let element = document.querySelector(`meta[${attribute}="${name}"]`);

    if (!element)
    {
        element = document.createElement('meta');
        element.setAttribute(attribute, name);
        document.head.append(element);
    }

    element.content = value;
}

// Accepts only an absolute HTTP or HTTPS public URL for social image metadata.
function normalizePublicUrl(value)
{
    try
    {
        const url = new URL(String(value || ''));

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

// Renders the project links and keeps the selected project expanded.
function renderProjectMenu(activeSlug = '')
{
    projectMenu.innerHTML = publicData.projects.map((project) =>
    {
        const activeClass = project.slug === activeSlug ? ' active' : '';
        const current = project.slug === activeSlug ? ' aria-current="page"' : '';

        return `
            <a class="nav-link project-link${activeClass}" data-project-nav="${escapeHTML(project.slug)}"
                href="#/project/${encodeURIComponent(project.slug)}"${current}>
                ${escapeHTML(project.name)}
            </a>
        `;
    }).join('');
}

// Opens or closes the dashboard project list.
function toggleProjectMenu()
{
    const expanded = dashboardToggle.getAttribute('aria-expanded') === 'true';
    setProjectMenuOpen(!expanded);
}

// Applies the accessible dashboard dropdown state.
function setProjectMenuOpen(open)
{
    dashboardToggle.setAttribute('aria-expanded', String(open));
    projectMenu.hidden = !open;
}

// Opens or closes the navigation drawer on narrow screens.
function toggleMobileDrawer()
{
    const isOpen = document.body.classList.toggle('drawer-open');
    document.querySelector('#mobile-menu-button').setAttribute('aria-expanded', String(isOpen));
    document.querySelector('#mobile-scrim').hidden = !isOpen;

    if (isOpen)
    {
        sidebar.removeAttribute('inert');
        document.querySelector('[data-nav="home"]').focus();
    }
    else
    {
        syncSidebarInteractivity();
    }
}

// Closes the mobile drawer and returns focus to its menu button.
function closeMobileDrawer()
{
    const drawerWasOpen = document.body.classList.contains('drawer-open');
    document.body.classList.remove('drawer-open');
    document.querySelector('#mobile-menu-button').setAttribute('aria-expanded', 'false');
    document.querySelector('#mobile-scrim').hidden = true;
    syncSidebarInteractivity();

    if (drawerWasOpen)
    {
        document.querySelector('#mobile-menu-button').focus();
    }
}

// Hides collapsed mobile navigation from keyboard and assistive-technology users.
function syncSidebarInteractivity()
{
    const isMobile = window.matchMedia('(max-width: 760px)').matches;
    const drawerIsOpen = document.body.classList.contains('drawer-open');

    if (!isMobile)
    {
        sidebar.removeAttribute('inert');
        document.body.classList.remove('drawer-open');
        document.querySelector('#mobile-scrim').hidden = true;
        document.querySelector('#mobile-menu-button').setAttribute('aria-expanded', 'false');
        return;
    }

    sidebar.toggleAttribute('inert', !drawerIsOpen);
}

// Closes the mobile drawer with Escape and restores the menu-button focus.
function handleDrawerKeydown(event)
{
    if (event.key === 'Escape' && document.body.classList.contains('drawer-open'))
    {
        closeMobileDrawer();
    }
}

// Opens the global search field and focuses it.
function toggleGlobalSearch()
{
    const opening = globalSearch.hidden;
    globalSearch.hidden = !opening;
    searchToggle.setAttribute('aria-expanded', String(opening));

    if (opening)
    {
        globalSearchInput.focus();
    }
}

// Navigates to the global search route when a non-empty query is submitted.
function submitGlobalSearch(event)
{
    event.preventDefault();
    const query = globalSearchInput.value.trim();

    if (query)
    {
        window.location.hash = `/search?q=${encodeURIComponent(query)}`;
        closeMobileDrawer();
    }
}

// Parses the current hash and renders the matching static-viewer page.
async function renderRoute()
{
    if (!publicData)
    {
        return;
    }

    const route = parseRoute(window.location.hash);
    const projectSlug = route.name === 'project'
        ? route.slug
        : route.name === 'record'
            ? publicData.recordsById.get(route.id)?.project || ''
            : '';

    document.querySelector('[data-nav="home"]').classList.toggle('active', route.name === 'home');
    document.querySelector('[data-nav="home"]').toggleAttribute('aria-current', route.name === 'home');
    renderProjectMenu(projectSlug);
    setProjectMenuOpen(Boolean(projectSlug));
    closeMobileDrawer();

    if (route.name === 'home')
    {
        document.title = publicData.document.site?.title || 'Solana Municipal Advisory Group';
        renderHome();
        return;
    }

    if (route.name === 'project')
    {
        await renderProjectPage(route.slug);
        return;
    }

    if (route.name === 'record')
    {
        renderRecordPage(route.id);
        return;
    }

    if (route.name === 'search')
    {
        renderSearchPage(route.query);
        return;
    }

    document.title = `Page not found | ${publicData.document.site?.title || 'Solana Municipal Advisory Group'}`;
    content.innerHTML = `
        <section class="empty-state">
            <h1>Page not found</h1>
            <p>The page you requested doesn't exist.</p>
            <a class="button" href="#/home">Go to HOME</a>
        </section>
    `;
}

// Parses supported hash routes while safely handling malformed encoded values.
function parseRoute(hash)
{
    const routeText = String(hash || '#/home').replace(/^#\/?/, '');
    const queryIndex = routeText.indexOf('?');
    const path = queryIndex < 0 ? routeText : routeText.slice(0, queryIndex);
    const queryText = queryIndex < 0 ? '' : routeText.slice(queryIndex + 1);
    const parts = path.split('/').filter(Boolean);

    try
    {
        if (parts.length === 1 && parts[0] === 'home')
        {
            return { name: 'home' };
        }

        if (parts.length === 2 && parts[0] === 'project')
        {
            return { name: 'project', slug: decodeURIComponent(parts[1]) };
        }

        if (parts.length === 2 && parts[0] === 'record')
        {
            return { name: 'record', id: decodeURIComponent(parts[1]) };
        }

        if (parts.length === 1 && parts[0] === 'search')
        {
            return {
                name: 'search',
                query: new URLSearchParams(queryText).get('q') || ''
            };
        }
    }
    catch
    {
        return { name: 'not-found' };
    }

    return { name: 'not-found' };
}

// Renders exported mission, vision, program statistics, and latest activities.
function renderHome()
{
    const site = publicData.document.site || {};
    const title = String(site.title || 'Solana Municipal Advisory Group');
    const bannerPath = getBannerPath(site);
    const latestRecords = publicData.records.slice(0, 6);
    const projectStats = publicData.projects.map((project) =>
    {
        const slugClass = project.slug.replace(/[^a-z0-9-]/gi, '');

        return `
            <a class="project-stat stat-${escapeHTML(slugClass)}"
                href="#/project/${encodeURIComponent(project.slug)}"
                aria-label="Open ${escapeHTML(project.name)}">
                <span class="project-stat-title">${escapeHTML(project.name)}</span>
                <span class="project-stat-number">${Number(project.value).toLocaleString('en')}</span>
                <span class="project-stat-unit">${escapeHTML(project.unit_label)}</span>
            </a>
        `;
    }).join('');
    const bannerMarkup = bannerPath
        ? `<img class="banner" src="${bannerPath}" alt="${escapeHTML(title)} banner"
            width="1600" height="600" fetchpriority="high">`
        : `<div class="hero-title"><h1>${escapeHTML(title)}</h1></div>`;

    content.innerHTML = `
        ${bannerMarkup}
        <section class="mission-vision" aria-label="About the organization">
            <article class="text-card">
                <h2>Mission</h2>
                <p class="preserve-lines">${escapeHTML(site.mission || '')}</p>
            </article>
            <article class="text-card">
                <h2>Vision</h2>
                <p class="preserve-lines">${escapeHTML(site.vision || '')}</p>
            </article>
        </section>
        <section aria-labelledby="program-overview-title">
            <div class="section-heading">
                <h2 id="program-overview-title">Program Overview</h2>
            </div>
            <div class="home-lower">
                <div class="project-stats">${projectStats}</div>
                <aside class="total-card">
                    <h2>Total Accomplishment</h2>
                    <p>Average progress against the five program targets</p>
                    ${renderDonut(publicData.projects)}
                </aside>
            </div>
        </section>
        <section aria-labelledby="latest-activities-title">
            <div class="section-heading">
                <h2 id="latest-activities-title">Latest Activities</h2>
            </div>
            ${latestRecords.length
                ? `<div class="record-grid">${latestRecords.map((record) =>
                    recordCardMarkup(record, true)).join('')}</div>`
                : `<div class="empty-state"><p>No records yet.</p></div>`}
        </section>
    `;
}

// Creates a safe record card with its cover photo and optional project tag.
function recordCardMarkup(record, showProject)
{
    const photo = record.photos[0];
    const thumbnailPath = getPhotoPath(photo, true) || getPhotoPath(photo);
    const project = publicData.projectsBySlug.get(record.project);
    const cover = thumbnailPath
        ? `<img class="record-cover" src="${thumbnailPath}" alt="${escapeHTML(record.activity_type || 'Activity')} photo"
            width="640" height="400" loading="lazy">`
        : '<div class="record-cover" aria-hidden="true"></div>';
    const projectTag = showProject && project
        ? `<span class="project-tag">${escapeHTML(project.name)}</span>`
        : '';

    return `
        <a class="record-card" href="#/record/${encodeURIComponent(record.id)}">
            ${cover}
            <div class="record-card-body">
                ${projectTag}
                <div class="record-date">${escapeHTML(formatDate(record.date))}</div>
                <h3>${escapeHTML(record.activity_type || '')}</h3>
                <p class="record-location">${escapeHTML(record.location || '')}</p>
            </div>
        </a>
    `;
}

// Opens the requested project's page and displays a friendly unknown-project state.
async function renderProjectPage(slug)
{
    const project = publicData.projectsBySlug.get(slug);

    if (!project)
    {
        renderNotFound();
        return;
    }

    document.title = `${project.name} | ${publicData.document.site?.title || 'Solana Municipal Advisory Group'}`;
    projectVisibleCount = 12;
    content.innerHTML = `
        <header class="page-heading">
            <div>
                <h1>${escapeHTML(project.name)}</h1>
                <p>${Number(project.value).toLocaleString('en')} ${escapeHTML(project.unit_label)}</p>
            </div>
        </header>
        <div class="project-controls">
            <label class="sr-only" for="project-search">Search ${escapeHTML(project.name)} records</label>
            <input class="project-search" id="project-search" type="search"
                placeholder="Search activity type, location, date, or remarks…" autocomplete="off">
            <span class="result-count" id="project-result-count"></span>
        </div>
        <div id="project-records"></div>
    `;
    const searchInput = content.querySelector('#project-search');
    searchInput.addEventListener('input', () =>
    {
        projectVisibleCount = 12;
        renderProjectRecords(project, searchInput.value);
    });
    renderProjectRecords(project, '');
}

// Filters project records and renders the current 12-record page.
function renderProjectRecords(project, query)
{
    const projectRecords = publicData.recordsByProject.get(project.slug) || [];
    const matches = searchRecords(publicData, query, projectRecords);
    const shown = matches.slice(0, projectVisibleCount);
    const count = content.querySelector('#project-result-count');
    const list = content.querySelector('#project-records');

    count.textContent = `${matches.length} record${matches.length === 1 ? '' : 's'}`;

    if (!matches.length)
    {
        const message = projectRecords.length ? 'No matching records.' : 'No records yet.';
        list.innerHTML = `<div class="empty-state"><p>${message}</p></div>`;
        return;
    }

    const loadMore = matches.length > shown.length
        ? '<button class="button button-secondary load-more" id="load-more-records" type="button">Load more</button>'
        : '';
    list.innerHTML = `
        <div class="record-grid">${shown.map((record) =>
            recordCardMarkup(record, false)).join('')}</div>
        ${loadMore}
    `;
    const loadMoreButton = list.querySelector('#load-more-records');

    if (loadMoreButton)
    {
        loadMoreButton.addEventListener('click', () =>
        {
            projectVisibleCount += 12;
            renderProjectRecords(project, query);
        });
    }
}

// Renders an unknown-route message with a link back to HOME.
function renderNotFound()
{
    document.title = `Page not found | ${publicData.document.site?.title || 'Solana Municipal Advisory Group'}`;
    content.innerHTML = `
        <section class="empty-state">
            <h1>Page not found</h1>
            <p>The page you requested doesn't exist.</p>
            <a class="button" href="#/home">Go to HOME</a>
        </section>
    `;
}

// Renders global search results and marks the matching query terms.
function renderSearchPage(query)
{
    const trimmedQuery = String(query || '').trim();
    const matches = trimmedQuery ? searchRecords(publicData, trimmedQuery) : [];

    document.title = `Search | ${publicData.document.site?.title || 'Solana Municipal Advisory Group'}`;
    content.innerHTML = `
        <header class="page-heading">
            <div>
                <h1>Search activities</h1>
                <p>${trimmedQuery
                    ? `${matches.length} result${matches.length === 1 ? '' : 's'} for “${escapeHTML(trimmedQuery)}”`
                    : 'Enter a search term to find activities across all projects.'}</p>
            </div>
        </header>
        ${matches.length
            ? `<div class="record-grid">${matches.map((record) =>
                searchResultMarkup(record, trimmedQuery)).join('')}</div>`
            : trimmedQuery
                ? '<div class="empty-state"><p>No matching activities found.</p></div>'
                : ''}
    `;
}

// Creates a search result card with escaped, highlighted text.
function searchResultMarkup(record, query)
{
    const project = publicData.projectsBySlug.get(record.project);
    const terms = String(query || '').trim().split(/\s+/).filter(Boolean);
    const activityType = highlightTerms(record.activity_type || '', terms);
    const location = highlightTerms(record.location || '', terms);
    const remarks = searchExcerpt(record.remarks || '', terms);
    const photo = record.photos[0];
    const thumbnailPath = getPhotoPath(photo, true) || getPhotoPath(photo);
    const cover = thumbnailPath
        ? `<img class="record-cover" src="${thumbnailPath}" alt="${escapeHTML(record.activity_type || 'Activity')} photo"
            width="640" height="400" loading="lazy">`
        : '<div class="record-cover" aria-hidden="true"></div>';

    return `
        <a class="record-card" href="#/record/${encodeURIComponent(record.id)}">
            ${cover}
            <div class="record-card-body">
                <span class="project-tag">${escapeHTML(project?.name || '')}</span>
                <div class="record-date">${highlightTerms(record.date || '', terms)}</div>
                <h3>${activityType}</h3>
                <p class="record-location">${location}</p>
                ${remarks}
            </div>
        </a>
    `;
}

// Returns a bounded, safely escaped excerpt of matching remarks.
function searchExcerpt(value, terms)
{
    const text = String(value || '').trim();

    if (!text)
    {
        return '';
    }

    const normalizedText = text.toLocaleLowerCase('en');
    const firstMatch = terms.reduce((earliest, term) =>
    {
        const position = normalizedText.indexOf(term.toLocaleLowerCase('en'));

        if (position < 0)
        {
            return earliest;
        }

        return earliest < 0 ? position : Math.min(earliest, position);
    }, -1);
    const start = firstMatch > 80 ? firstMatch - 70 : 0;
    const end = Math.min(text.length, start + 180);
    const excerpt = `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;

    return `<p class="search-excerpt">${highlightTerms(excerpt, terms)}</p>`;
}

// Escapes source text before wrapping case-insensitive query matches in marks.
function highlightTerms(value, terms)
{
    let output = escapeHTML(value);

    for (const term of terms)
    {
        const escapedTerm = escapeHTML(term);

        if (!escapedTerm)
        {
            continue;
        }

        const matcher = new RegExp(`(${escapeRegExp(escapedTerm)})`, 'gi');
        output = output.replace(matcher, '<mark class="highlight">$1</mark>');
    }

    return output;
}

// Escapes regex metacharacters in a search term.
function escapeRegExp(value)
{
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Renders a missing record or route without exposing raw input.
function renderRecordMissing()
{
    document.title = `Record not found | ${publicData.document.site?.title || 'Solana Municipal Advisory Group'}`;
    content.innerHTML = `
        <section class="empty-state">
            <h1>Record not found</h1>
            <p>This activity may have been removed from the latest public export.</p>
            <a class="button" href="#/home">Go to HOME</a>
        </section>
    `;
}

// Renders the complete record details, photo gallery, and related record links.
function renderRecordPage(id)
{
    const record = publicData.recordsById.get(id);

    if (!record)
    {
        renderRecordMissing();
        return;
    }

    const project = publicData.projectsBySlug.get(record.project);
    const projectRecords = publicData.recordsByProject.get(record.project) || [];
    const recordIndex = projectRecords.findIndex((item) => item.id === record.id);
    const previousRecord = projectRecords[recordIndex + 1];
    const nextRecord = projectRecords[recordIndex - 1];
    const photoMarkup = record.photos.map((photo, index) =>
    {
        const path = getPhotoPath(photo, true) || getPhotoPath(photo);

        if (!path)
        {
            return '';
        }

        const width = safeDimension(photo.w);
        const height = safeDimension(photo.h);

        return `
            <button class="gallery-button" type="button" data-photo-index="${index}"
                aria-label="Open photo ${index + 1}">
                <img src="${path}" alt="${escapeHTML(record.activity_type || 'Activity')} photo ${index + 1}"
                    width="${width}" height="${height}" loading="lazy">
            </button>
        `;
    }).join('');
    const photoActions = `
        ${record.photos.length
            ? '<button class="button" id="download-zip" type="button">Download all photos (ZIP)</button>'
            : ''}
        <button class="button button-secondary" id="download-pdf" type="button">Download as PDF</button>
    `;
    const previousLink = previousRecord
        ? `<a class="button button-secondary" href="#/record/${encodeURIComponent(previousRecord.id)}">← Previous record</a>`
        : '';
    const nextLink = nextRecord
        ? `<a class="button button-secondary" href="#/record/${encodeURIComponent(nextRecord.id)}">Next record →</a>`
        : '';

    document.title = `${record.activity_type || 'Activity'} | ${publicData.document.site?.title || 'Solana Municipal Advisory Group'}`;
    content.innerHTML = `
        <nav class="breadcrumbs" aria-label="Breadcrumb">
            <a href="#/home">Home</a>
            <span aria-hidden="true">›</span>
            <a href="#/project/${encodeURIComponent(record.project)}">${escapeHTML(project?.name || 'Project')}</a>
            <span aria-hidden="true">›</span>
            <span aria-current="page">Record</span>
        </nav>
        <div class="record-actions">
            <button class="button button-secondary" id="record-back" type="button">← Back</button>
            <button class="button button-secondary" id="copy-link" type="button">Copy link</button>
            ${photoActions}
        </div>
        <header class="page-heading">
            <div>
                <h1>${escapeHTML(record.activity_type || 'Activity')}</h1>
                <p>${escapeHTML(project?.name || '')}</p>
            </div>
        </header>
        <dl class="record-details">
            <div>
                <dt>Date</dt>
                <dd>${escapeHTML(formatDate(record.date))}</dd>
            </div>
            <div>
                <dt>Location</dt>
                <dd>${escapeHTML(record.location || '')}</dd>
            </div>
        </dl>
        <section class="remarks-section" aria-labelledby="remarks-heading">
            <h2 id="remarks-heading">Remarks</h2>
            <div class="remarks-text">${escapeHTML(record.remarks || '')}</div>
        </section>
        <section aria-labelledby="photos-heading">
            <div class="section-heading">
                <h2 id="photos-heading">Photos</h2>
            </div>
            ${photoMarkup
                ? `<div class="photo-gallery">${photoMarkup}</div>`
                : '<div class="empty-state"><p>No photos are available for this activity.</p></div>'}
        </section>
        <nav class="record-links" aria-label="Other records">
            ${previousLink}
            ${nextLink}
        </nav>
    `;

    content.querySelector('#record-back').addEventListener('click', () =>
    {
        window.location.hash = `/project/${encodeURIComponent(record.project)}`;
    });
    content.querySelector('#copy-link').addEventListener('click', async () =>
    {
        try
        {
            await copyText(createShareUrl(record.id));
            showToast('Record link copied.');
        }
        catch (error)
        {
            console.error('Unable to copy the record link.', error);
            showToast('Unable to copy the link. Please copy it from the address bar.');
        }
    });
    content.querySelectorAll('[data-photo-index]').forEach((button) =>
    {
        button.addEventListener('click', () =>
        {
            openLightbox(record.photos, Number(button.dataset.photoIndex),
                record.activity_type || 'Activity', async (photo) =>
                {
                    await downloadPhoto(photo, record.activity_type || 'activity');
                    showToast('Photo download started.');
                }, (error) =>
                {
                    showToast(error.message || 'The photo could not be downloaded.');
                });
        });
    });

    const zipButton = content.querySelector('#download-zip');

    if (zipButton)
    {
        zipButton.addEventListener('click', async () =>
        {
            await runDownload(zipButton, () =>
                downloadPhotosZip(record, project?.name || 'Project'));
        });
    }

    const pdfButton = content.querySelector('#download-pdf');

    if (pdfButton)
    {
        pdfButton.addEventListener('click', async () =>
        {
            await runDownload(pdfButton, () =>
                downloadRecordPdf(record, project?.name || 'Project'));
        });
    }
}

// Returns a safe positive image dimension for HTML width and height attributes.
function safeDimension(value)
{
    const dimension = Number(value);
    return Number.isInteger(dimension) && dimension > 0 && dimension <= 10000
        ? dimension
        : 640;
}

// Runs a download action and reports failures instead of silently ignoring them.
async function runDownload(button, action)
{
    button.disabled = true;

    try
    {
        await action();
        showToast('Your download is ready.');
    }
    catch (error)
    {
        console.error('Unable to create the requested download.', error);
        showToast(error.message || 'The download could not be created.');
    }
    finally
    {
        button.disabled = false;
    }
}

// Builds the canonical share-page URL using the configured public URL when present.
function createShareUrl(id)
{
    const publicUrl = normalizePublicUrl(publicData.document.site?.public_url);

    if (publicUrl)
    {
        return `${publicUrl}/r/${encodeURIComponent(id)}.html`;
    }

    const siteRoot = new URL('./', window.location.href);
    return new URL(`r/${encodeURIComponent(id)}.html`, siteRoot).href;
}

// Shows a temporary, screen-reader-announced message.
function showToast(message)
{
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    toastRegion.append(toast);
    window.setTimeout(() =>
    {
        toast.remove();
    }, 3500);
}

// Copies text to the clipboard with a browser-compatible fallback.
async function copyText(value)
{
    if (navigator.clipboard && window.isSecureContext)
    {
        await navigator.clipboard.writeText(value);
        return;
    }

    const field = document.createElement('textarea');
    field.value = value;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();

    if (!copied)
    {
        throw new Error('The browser could not copy the record link.');
    }
}

// Starts the viewer after all page elements are available.
startViewer();
