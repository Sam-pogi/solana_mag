import {
    deleteRecord,
    getAllData,
    getGithubSettings,
    getMeta,
    getUnpublishedCount,
    getProjectSummary,
    getProjects,
    getRecord,
    getRecordPage,
    getSettings,
    getSuggestions,
    saveRecord,
    saveGithubSettings,
    saveSetting,
    updateProjectTargets
} from './db.js';
import {
    changePassword,
    getLockRemaining,
    hasAdminPassword,
    isUnlocked,
    setAdminPassword,
    signIn,
    signOut,
    startInactivityLock
} from './auth.js';
import {
    createPreviewUrl,
    resizeImage,
    revokePreviewUrl,
    validateImageFile
} from './images.js';
import { getBackupStatus, downloadFullBackup, restoreFullBackup } from './backup.js';
import { downloadExportZip, exportToDirectory, getExportStatus } from './export.js';
import { getPublishEstimate, publishToGithub, testGithubConnection } from './github.js';
import { renderDonut } from '../../../site/assets/js/shared/stats.js';
import {
    confirmDialog,
    escapeHTML,
    formatDate,
    formatDateTime,
    setBusy,
    showLightbox,
    showModal,
    showToast
} from './ui.js';

const app = document.querySelector('#app');
const appState = {
    user: null,
    projects: [],
    dirty: false,
    saving: false,
    previousHash: window.location.hash,
    ignoreHashChange: false,
    hashPromptOpen: false,
    publishing: false,
    autoPublishTimer: null,
    autoPublishQueued: false,
    projectPages: new Map(),
    projectSearches: new Map()
};

// Returns trusted inline SVG icons used by the navigation and forms.
function icon(name)
{
    const icons = {
        home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"></path></svg>',
        dashboard: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="1"></rect><rect x="13" y="3" width="8" height="5" rx="1"></rect><rect x="13" y="10" width="8" height="11" rx="1"></rect><rect x="3" y="13" width="8" height="8" rx="1"></rect></svg>',
        logout: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 17l5-5-5-5"></path><path d="M15 12H3"></path><path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6"></path></svg>',
        menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"></path></svg>',
        search: '<svg class="search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"></circle><path d="m16 16 5 5"></path></svg>',
        upload: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4"></path><path d="m7 9 5-5 5 5"></path><path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"></path></svg>'
    };

    return icons[name] || '';
}

// Resolves the current hash into a supported admin route.
function resolveRoute()
{
    const hash = window.location.hash.replace(/^#\/?/, '');
    const [path, query = ''] = hash.split('?');
    const parts = path.split('/').filter(Boolean);

    if (!parts.length || parts[0] === 'home')
    {
        return { name: 'home' };
    }

    if (parts[0] === 'project' && parts[1])
    {
        return { name: 'project', slug: parts[1] };
    }

    if (parts[0] === 'record' && parts[1] === 'new')
    {
        const params = new URLSearchParams(query);
        return {
            name: 'new-record',
            slug: params.get('project') || ''
        };
    }

    if (parts[0] === 'record' && parts[1] && parts[2] === 'edit')
    {
        return { name: 'edit-record', id: parts[1] };
    }

    if (parts[0] === 'record' && parts[1])
    {
        return { name: 'view-record', id: parts[1] };
    }

    if (parts[0] === 'settings')
    {
        return { name: 'settings' };
    }

    if (parts[0] === 'publish')
    {
        return { name: 'publish' };
    }

    if (parts[0] === 'backup')
    {
        return { name: 'backup' };
    }

    return { name: 'home' };
}

// Returns the top-bar title for the current route.
function currentTitle(route)
{
    if (route.name === 'home')
    {
        return 'Home';
    }

    if (route.name === 'settings')
    {
        return 'Settings';
    }

    if (route.name === 'publish')
    {
        return 'Export / Publish';
    }

    if (route.name === 'backup')
    {
        return 'Backup / Restore';
    }

    if (route.name === 'project' || route.name === 'new-record')
    {
        const project = appState.projects.find((item) => item.slug === route.slug);
        return project ? project.name : 'Project';
    }

    return route.name === 'edit-record' ? 'Edit Record' : 'View Record';
}

// Renders the first-use password setup form.
function renderPasswordSetup(message = '')
{
    appState.user = null;
    app.innerHTML = `
        <main class="signin-page">
            <section class="signin-card" aria-labelledby="signin-title">
                <div class="signin-brand">
                    <img src="./assets/img/logo.png" alt="">
                    <h1 id="signin-title">Set up admin password</h1>
                    <p>Activities Monitoring and Record Keeping</p>
                </div>
                <form class="signin-form" id="password-setup-form">
                    <div class="field">
                        <label for="new-password">Password</label>
                        <input id="new-password" name="password" type="password"
                            autocomplete="new-password" minlength="8" required>
                    </div>
                    <div class="field">
                        <label for="confirm-password">Confirm password</label>
                        <input id="confirm-password" name="confirm" type="password"
                            autocomplete="new-password" minlength="8" required>
                    </div>
                    <p class="signin-error" id="signin-error" role="alert">${escapeHTML(message)}</p>
                    <p class="field-hint">This local password lock is not real security. It only deters casual access to this PC.</p>
                    <button class="button button-primary signin-submit" type="submit">Set password</button>
                </form>
            </section>
        </main>
    `;

    const form = app.querySelector('#password-setup-form');
    const error = app.querySelector('#signin-error');
    const submit = form.querySelector('button[type="submit"]');
    form.addEventListener('submit', async (event) =>
    {
        event.preventDefault();
        const password = form.elements.password.value;

        if (password !== form.elements.confirm.value)
        {
            error.textContent = 'The passwords do not match.';
            return;
        }

        setBusy(submit, true, 'Setting up…');

        try
        {
            await setAdminPassword(password);
            signOut();
            renderSignIn('Password created. Sign in to continue.');
        }
        catch (setupError)
        {
            error.textContent = setupError.message;
            setBusy(submit, false);
        }
    });
}

// Renders the password-only sign-in form and failed-attempt cooldown.
function renderSignIn(message = '')
{
    appState.user = null;
    app.innerHTML = `
        <main class="signin-page">
            <section class="signin-card" aria-labelledby="signin-title">
                <div class="signin-brand">
                    <img src="./assets/img/logo.png" alt="">
                    <h1 id="signin-title">Solana Municipal Advisory Group</h1>
                    <p>Activities Monitoring and Record Keeping</p>
                </div>
                <form class="signin-form" id="signin-form">
                    <div class="field">
                        <label for="signin-password">Password</label>
                        <input id="signin-password" name="password" type="password"
                            autocomplete="current-password" required>
                    </div>
                    <p class="signin-error" id="signin-error" role="alert">${escapeHTML(message)}</p>
                    <button class="button button-primary signin-submit" type="submit">Sign in</button>
                </form>
            </section>
        </main>
    `;

    const form = app.querySelector('#signin-form');
    const error = app.querySelector('#signin-error');
    const submit = form.querySelector('button[type="submit"]');
    let countdownTimer = 0;

    const refreshCooldown = () =>
    {
        const seconds = Math.ceil(getLockRemaining() / 1000);
        submit.disabled = seconds > 0;
        submit.textContent = seconds > 0 ? `Try again in ${seconds}s` : 'Sign in';

        if (!seconds)
        {
            window.clearInterval(countdownTimer);
        }
    };

    refreshCooldown();
    countdownTimer = window.setInterval(refreshCooldown, 1000);
    form.addEventListener('submit', async (event) =>
    {
        event.preventDefault();
        setBusy(submit, true, 'Signing in…');
        error.textContent = '';

        try
        {
            await signIn(form.elements.password.value);
            appState.user = { name: 'Local admin' };
            appState.dirty = false;
            startInactivityLock(() =>
            {
                appState.user = null;
                appState.dirty = false;
                renderSignIn('Locked after 15 minutes of inactivity. Sign in again.');
            });
            if (window.location.hash !== '#/home')
            {
                appState.ignoreHashChange = true;
                window.location.hash = '#/home';
            }

            await renderAuthenticated();
        }
        catch (signInError)
        {
            error.textContent = signInError.message;
            refreshCooldown();
        }
        finally
        {
            if (document.body.contains(submit) && !submit.disabled)
            {
                setBusy(submit, false);
            }
        }
    });
}

// Renders the shared admin navigation shell.
function renderShell(route)
{
    const title = currentTitle(route);
    const activeProject = ['project', 'new-record'].includes(route.name)
        ? route.slug
        : '';
    const menuOpen = appState.projects.some((project) => project.slug === activeProject);
    const projectLinks = appState.projects.map((project) => `
        <a class="project-nav-link${activeProject === project.slug ? ' active' : ''}"
            href="#/project/${encodeURIComponent(project.slug)}"
            ${activeProject === project.slug ? 'aria-current="page"' : ''}>
            ${escapeHTML(project.name)}
        </a>
    `).join('');

    app.innerHTML = `
        <div class="admin-shell">
            <aside class="sidebar" id="sidebar" aria-label="Main navigation">
                <a class="brand" href="#/home">
                    <img src="./assets/img/logo.png" alt="">
                    <span class="brand-title">Solana Municipal<br>Advisory Group</span>
                </a>
                <nav class="sidebar-nav">
                    <a class="nav-link${route.name === 'home' ? ' active' : ''}" href="#/home"
                        ${route.name === 'home' ? 'aria-current="page"' : ''}>
                        <span class="nav-icon">${icon('home')}</span><span>HOME</span>
                    </a>
                    <details class="dashboard-menu" ${menuOpen ? 'open' : ''}>
                        <summary class="dashboard-toggle">
                            <span class="dashboard-label">
                                <span class="nav-icon">${icon('dashboard')}</span><span>DASHBOARD</span>
                            </span>
                            <svg class="chevron" viewBox="0 0 20 20" aria-hidden="true">
                                <path d="m5 7 5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.8"></path>
                            </svg>
                        </summary>
                        <div class="project-nav-list">${projectLinks}</div>
                    </details>
                    <a class="nav-link${route.name === 'publish' ? ' active' : ''}" href="#/publish">
                        <span class="nav-icon">${icon('upload')}</span><span>EXPORT / PUBLISH</span>
                    </a>
                    <a class="nav-link${route.name === 'backup' ? ' active' : ''}" href="#/backup">
                        <span class="nav-icon">${icon('dashboard')}</span><span>BACKUP / RESTORE</span>
                    </a>
                    <a class="nav-link${route.name === 'settings' ? ' active' : ''}" href="#/settings">
                        <span class="nav-icon">${icon('dashboard')}</span><span>SETTINGS</span>
                    </a>
                </nav>
                <div class="sidebar-footer">
                    <button class="logout-button" id="logout-button" type="button">
                        <span class="nav-icon">${icon('logout')}</span><span>Logout</span>
                    </button>
                </div>
            </aside>
            <button type="button" class="mobile-scrim" id="mobile-scrim" aria-label="Close navigation"></button>
            <main class="main-area">
                <header class="topbar">
                    <div class="topbar-title-wrap">
                        <button class="menu-toggle" id="menu-toggle" type="button" aria-label="Open navigation"
                            aria-expanded="false">${icon('menu')}</button>
                        <h1>${escapeHTML(title)}</h1>
                    </div>
                    <div class="topbar-status">
                        <span class="publish-chip" id="unpublished-chip">Loading changes…</span>
                        <button class="button button-primary button-small publish-now" type="button"
                            ${navigator.onLine ? '' : 'disabled'}>Publish to website</button>
                        <span class="user-email">Local admin</span>
                    </div>
                </header>
                <div class="github-publish-feedback" id="publish-feedback" role="status" aria-live="polite"></div>
                <div class="github-publish-progress" id="publish-progress" hidden
                    role="status" aria-live="polite">
                    <span id="publish-progress-label">Preparing publish…</span>
                    <div class="progress-track" aria-hidden="true">
                        <span id="publish-progress-fill"></span>
                    </div>
                </div>
                <div class="content-wrap">
                    <section class="content-card" id="page-content" aria-live="polite">
                        <div class="skeleton skeleton-card"></div>
                    </section>
                </div>
            </main>
        </div>
    `;

    app.querySelector('#menu-toggle').addEventListener('click', () =>
    {
        const sidebar = app.querySelector('#sidebar');
        const isOpen = sidebar.classList.toggle('is-open');
        app.querySelector('#mobile-scrim').classList.toggle('is-visible', isOpen);
        app.querySelector('#menu-toggle').setAttribute('aria-expanded', String(isOpen));
    });
    app.querySelector('#mobile-scrim').addEventListener('click', closeMobileMenu);
    app.querySelectorAll('.project-nav-link, .nav-link, .brand').forEach((link) =>
    {
        link.addEventListener('click', closeMobileMenu);
    });
    app.querySelector('#logout-button').addEventListener('click', async () =>
    {
        const confirmed = await confirmDialog('Lock the local admin page?', {
            confirmLabel: 'Logout'
        });

        if (!confirmed)
        {
            return;
        }

        try
        {
            signOut();
            appState.user = null;
            appState.dirty = false;
            renderSignIn();
        }
        catch (error)
        {
            showToast(`Could not sign out: ${error.message}`, { error: true });
        }
    });
    app.querySelector('.publish-now').addEventListener('click', async (event) =>
    {
        await runPublish(event.currentTarget, false);
    });
    updateUnpublishedChip();
    updatePublishButtons();
}

// Refreshes the top-bar count of local changes that still need publishing.
async function updateUnpublishedChip()
{
    const chip = app.querySelector('#unpublished-chip');

    if (!chip)
    {
        return;
    }

    try
    {
        const status = await getExportStatus();
        const label = status.unpublishedCount === 1 ? 'change' : 'changes';
        chip.textContent = `${status.unpublishedCount} ${label} not yet published`;
    }
    catch (error)
    {
        chip.textContent = `Publish status unavailable: ${error.message}`;
    }
}

// Enables publishing buttons only while online and not already publishing.
function updatePublishButtons()
{
    app.querySelectorAll('.publish-now').forEach((button) =>
    {
        button.disabled = !navigator.onLine || appState.publishing;
        button.textContent = appState.publishing ? 'Publishing…' : 'Publish to website';
    });
}

// Updates the persistent publishing progress display.
function setPublishProgress(completed, total)
{
    const progress = app.querySelector('#publish-progress');
    const label = app.querySelector('#publish-progress-label');
    const fill = app.querySelector('#publish-progress-fill');

    if (!progress || !label || !fill)
    {
        return;
    }

    progress.hidden = false;
    label.textContent = total
        ? `Uploading ${completed} / ${total} files`
        : 'Preparing publish…';
    fill.style.width = total ? `${Math.round(completed / total * 100)}%` : '0%';
}

// Hides the persistent publishing progress display after a publish attempt.
function clearPublishProgress()
{
    const progress = app.querySelector('#publish-progress');

    if (progress)
    {
        progress.hidden = true;
    }
}

// Schedules one debounced publish after successful record mutations.
async function scheduleAutoPublish()
{
    const settings = await getGithubSettings();

    if (!settings.autoPublish)
    {
        return;
    }

    window.clearTimeout(appState.autoPublishTimer);
    appState.autoPublishTimer = window.setTimeout(async () =>
    {
        if (!navigator.onLine)
        {
            appState.autoPublishQueued = true;
            showToast('Will publish when online.');
            return;
        }

        appState.autoPublishQueued = false;
        showToast('Auto-publishing saved changes…');
        await runPublish(null, true);
    }, 5000);
}

// Publishes generated files and reports safe links, progress, and retryable failures.
async function runPublish(button, automatic)
{
    if (appState.publishing || !navigator.onLine)
    {
        return;
    }

    appState.publishing = true;
    updatePublishButtons();
    setPublishProgress(0, 0);

    try
    {
        const estimate = await getPublishEstimate();
        const warnings = [];

        if (estimate.oversizedFiles.length)
        {
            warnings.push(`${estimate.oversizedFiles.length} file(s) exceed 20 MB.`);
        }

        if (estimate.totalBytes > 50 * 1024 * 1024)
        {
            warnings.push('The generated files total more than 50 MB.');
        }

        if (warnings.length)
        {
            const warning = `${warnings.join(' ')} Consider compressing photos.`;

            if (automatic)
            {
                showToast(warning, { error: true, duration: 10000 });
            }
            else
            {
                const confirmed = await confirmDialog(warning, {
                    title: 'Large files detected',
                    confirmLabel: 'Publish anyway'
                });

                if (!confirmed)
                {
                    return;
                }
            }
        }

        const result = await publishToGithub(setPublishProgress);
        await updateUnpublishedChip();

        if (resolveRoute().name === 'publish')
        {
            await renderPublishPage(app.querySelector('#page-content'));
        }

        if (result.upToDate)
        {
            showPublishFeedback('Everything is up to date.', result);
            showToast('Everything is up to date.');
        }
        else
        {
            showPublishFeedback(
                'Published. The live site will update in about 1 to 2 minutes.',
                result
            );
            showToast('Published. The live site will update in about 1 to 2 minutes.');
        }
    }
    catch (error)
    {
        showToast(`Publish failed: ${error.message}`, {
            error: true,
            duration: 10000,
            retry: () => runPublish(button, automatic)
        });
    }
    finally
    {
        appState.publishing = false;
        updatePublishButtons();
        clearPublishProgress();

        if (button && document.body.contains(button))
        {
            button.disabled = !navigator.onLine;
        }
    }
}

// Renders the publish result and safe external links using DOM text nodes.
function showPublishFeedback(message, result)
{
    const feedback = app.querySelector('#publish-feedback');

    if (!feedback)
    {
        return;
    }

    feedback.replaceChildren();
    const messageElement = document.createElement('p');
    messageElement.textContent = message;
    feedback.append(messageElement);

    if (!result.upToDate)
    {
        addSafePublishLink(feedback, result.commitUrl, 'View commit', 'https://github.com/');
    }

    addSafePublishLink(feedback, result.publicUrl, 'Open public site', result.publicUrl);
}

// Adds a validated external link without interpolating user-controlled text as HTML.
function addSafePublishLink(container, href, label, expectedOrigin)
{
    try
    {
        const url = new URL(href);
        const expected = new URL(expectedOrigin);

        if (!['https:', 'http:'].includes(url.protocol) || url.origin !== expected.origin)
        {
            return;
        }

        const link = document.createElement('a');
        link.href = url.href;
        link.textContent = label;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        container.append(link);
    }
    catch
    {
        return;
    }
}

// Queues pending auto-published changes when the browser loses connectivity.
async function handleOffline()
{
    updatePublishButtons();
    const settings = await getGithubSettings();
    const count = await getUnpublishedCount();

    if (settings.autoPublish && count > 0)
    {
        appState.autoPublishQueued = true;
        showToast('Will publish when online.');
    }
}

// Publishes queued automatic changes after connectivity returns.
async function handleOnline()
{
    updatePublishButtons();

    if (appState.autoPublishQueued)
    {
        const settings = await getGithubSettings();

        if (settings.autoPublish)
        {
            appState.autoPublishQueued = false;
            showToast('Connection restored. Publishing queued changes…');
            await runPublish(null, true);
        }
    }
}

// Closes the responsive sidebar after navigation.
function closeMobileMenu()
{
    const sidebar = app.querySelector('#sidebar');
    const scrim = app.querySelector('#mobile-scrim');
    const toggle = app.querySelector('#menu-toggle');

    sidebar?.classList.remove('is-open');
    scrim?.classList.remove('is-visible');
    toggle?.setAttribute('aria-expanded', 'false');
}

// Displays a retryable page-level error.
function showPageError(container, error, retry)
{
    container.innerHTML = `
        <div class="error-state">
            <p>${escapeHTML(error.message || 'The page could not be loaded.')}</p>
            <button class="button button-secondary" type="button">Retry</button>
        </div>
    `;
    container.querySelector('button').addEventListener('click', retry);
}

// Loads project data and dispatches rendering for the current route.
async function renderAuthenticated()
{
    if (!appState.user || !isUnlocked())
    {
        renderSignIn();
        return;
    }

    try
    {
        appState.projects = await getProjects();
    }
    catch (error)
    {
        signOut();
        renderSignIn(`Could not load local projects: ${error.message}`);
        return;
    }

    const route = resolveRoute();

    if (route.slug && !appState.projects.some((project) => project.slug === route.slug))
    {
        window.location.hash = '#/home';
        return;
    }

    renderShell(route);
    const content = app.querySelector('#page-content');

    if (route.name === 'home')
    {
        await renderHome(content);
        return;
    }

    if (route.name === 'settings')
    {
        await renderSettings(content);
        return;
    }

    if (route.name === 'publish')
    {
        await renderPublishPage(content);
        return;
    }

    if (route.name === 'backup')
    {
        await renderBackupPage(content);
        return;
    }

    if (route.name === 'project')
    {
        await renderProjectPage(content, route.slug);
        return;
    }

    if (route.name === 'new-record' || route.name === 'edit-record')
    {
        await renderRecordForm(content, route);
        return;
    }

    await renderRecordView(content, route.id);
}

// Renders the program overview and mission/vision editors.
async function renderHome(container)
{
    try
    {
        const [projects, settings] = await Promise.all([
            getProjectSummary(),
            getSettings()
        ]);
        container.innerHTML = `
            <section class="dashboard-layout">
                <div class="dashboard-main">
                    <div class="page-heading">
                        <div>
                            <h2>Program overview</h2>
                            <p>Current accomplishments across all monitoring programs.</p>
                        </div>
                    </div>
                    <div class="dashboard-projects">
                        ${projects.map((project) => `
                            <a class="project-stat" href="#/project/${encodeURIComponent(project.slug)}"
                                aria-label="Open ${escapeHTML(project.name)}">
                                <span class="project-stat-title">${escapeHTML(project.name)}</span>
                                <span class="project-stat-number">${Number(project.value).toLocaleString('en')}</span>
                                <span class="project-stat-unit">${escapeHTML(project.unit_label)}</span>
                            </a>
                        `).join('')}
                    </div>
                    <div class="settings-grid">
                        ${settingCard('mission', 'Mission', settings.mission || '')}
                        ${settingCard('vision', 'Vision', settings.vision || '')}
                    </div>
                </div>
                <aside class="total-card">
                    <h2>Total Accomplishment</h2>
                    <p>Average progress against the five program targets</p>
                    ${renderDonut(projects)}
                    <button class="button button-secondary dashboard-targets" id="edit-targets-alt" type="button">
                        Edit targets
                    </button>
                </aside>
            </section>
        `;

        container.querySelector('#edit-targets-alt').addEventListener('click', () => openTargetsModal(projects));
        container.querySelectorAll('[data-setting-save]').forEach((button) =>
        {
            button.addEventListener('click', () => saveSettingFromForm(button));
        });
    }
    catch (error)
    {
        showPageError(container, error, () => renderHome(container));
    }
}

// Renders public site, GitHub publishing, and local password settings.
async function renderSettings(container)
{
    try
    {
        const [settings, githubSettings] = await Promise.all([
            getSettings(),
            getGithubSettings()
        ]);
        const bannerUrl = settings.banner instanceof Blob
            ? createPreviewUrl(settings.banner)
            : '';
        container.innerHTML = `
            <div class="page-heading">
                <div>
                    <h2>Settings</h2>
                    <p>Manage public site details and the local admin lock.</p>
                </div>
            </div>
            <div class="settings-grid">
                <section class="setting-card">
                    <h3>Public site details</h3>
                    <form id="site-settings-form" class="record-form">
                        <div class="field">
                            <label for="site-title">Public site title</label>
                            <input id="site-title" name="title" type="text"
                                value="${escapeHTML(settings.title || '')}" required>
                        </div>
                        <div class="field">
                            <label for="site-banner">Banner image (optional)</label>
                            <input id="site-banner" name="banner" type="file"
                                accept="image/jpeg,image/png,image/webp">
                            <span class="field-hint">JPG, PNG, or WebP. The image is resized in this browser.</span>
                        </div>
                        ${bannerUrl ? `<img class="settings-banner-preview" src="${escapeHTML(bannerUrl)}" alt="Current banner">` : ''}
                        ${bannerUrl ? '<button class="button button-secondary button-small" id="remove-banner" type="button">Remove banner</button>' : ''}
                        <div class="setting-actions">
                            <button class="button button-primary" type="submit">Save site details</button>
                        </div>
                    </form>
                </section>
                <section class="setting-card">
                    <h3>GitHub Publishing</h3>
                    <form id="github-settings-form" class="record-form">
                        <div class="field">
                            <label for="github-owner">Owner</label>
                            <input id="github-owner" name="owner" type="text"
                                value="${escapeHTML(githubSettings.owner)}" required>
                        </div>
                        <div class="field">
                            <label for="github-repository">Repository</label>
                            <input id="github-repository" name="repository" type="text"
                                value="${escapeHTML(githubSettings.repository)}" required>
                        </div>
                        <div class="field">
                            <label for="github-branch">Branch</label>
                            <input id="github-branch" name="branch" type="text"
                                value="${escapeHTML(githubSettings.branch)}" required>
                        </div>
                        <div class="field">
                            <label for="github-site-folder">Site folder in repository</label>
                            <input id="github-site-folder" name="siteFolder" type="text"
                                value="${escapeHTML(githubSettings.siteFolder)}" required>
                        </div>
                        <div class="field">
                            <label for="github-token">Fine-grained personal access token</label>
                            <input id="github-token" name="token" type="password"
                                autocomplete="new-password" placeholder="${githubSettings.token ? 'Token saved — enter a new token to replace it' : 'Enter token'}">
                            <span class="field-hint">${githubSettings.token ? 'A token is saved in this browser.' : 'No token is saved.'}</span>
                        </div>
                        <div class="field field-full">
                            <label class="checkbox-field" for="github-auto-publish">
                                <input id="github-auto-publish" name="autoPublish" type="checkbox"
                                    ${githubSettings.autoPublish ? 'checked' : ''}>
                                <span>Auto-publish after saving a record</span>
                            </label>
                        </div>
                        <p class="field-hint field-full">
                            Create a fine-grained token limited to this single repository, with only
                            <strong>Contents: Read and write</strong> permission. Keep the token private.
                        </p>
                        <p class="field-hint field-full" role="note">
                            Anyone with admin access on this PC and the token could change the repository.
                            Keep the admin password lock on and the token's repository scope minimal.
                        </p>
                        <div class="setting-actions">
                            <button class="button button-primary" type="submit">Save GitHub settings</button>
                            <button class="button button-secondary" id="test-github-connection" type="button">
                                Test connection
                            </button>
                            ${githubSettings.token ? '<button class="button button-secondary" id="remove-github-token" type="button">Remove token</button>' : ''}
                        </div>
                        <p class="field-hint" id="github-connection-status" role="status"></p>
                    </form>
                </section>
                <section class="setting-card">
                    <h3>Change admin password</h3>
                    <form id="change-password-form" class="record-form">
                        <div class="field">
                            <label for="current-password">Current password</label>
                            <input id="current-password" name="current" type="password"
                                autocomplete="current-password" required>
                        </div>
                        <div class="field">
                            <label for="changed-password">New password</label>
                            <input id="changed-password" name="password" type="password"
                                autocomplete="new-password" minlength="8" required>
                        </div>
                        <div class="field">
                            <label for="confirm-changed-password">Confirm new password</label>
                            <input id="confirm-changed-password" name="confirm" type="password"
                                autocomplete="new-password" minlength="8" required>
                        </div>
                        <p class="field-hint">This lock is not real security. It only keeps casual users out of this PC's admin page. Never deploy the admin folder.</p>
                        <div class="setting-actions">
                            <button class="button button-primary" type="submit">Change password</button>
                        </div>
                    </form>
                </section>
            </div>
        `;
        const bannerPreview = container.querySelector('.settings-banner-preview');

        if (bannerPreview)
        {
            const releasePreview = () => revokePreviewUrl(bannerUrl);
            bannerPreview.addEventListener('load', releasePreview, { once: true });
            bannerPreview.addEventListener('error', releasePreview, { once: true });
        }

        container.querySelector('#remove-banner')?.addEventListener('click', async () =>
        {
            const confirmed = await confirmDialog('Remove the current public banner image?', {
                title: 'Remove banner',
                confirmLabel: 'Remove'
            });

            if (!confirmed)
            {
                return;
            }

            try
            {
                await saveSetting('banner', null);
                updateUnpublishedChip();
                await renderSettings(container);
                showToast('Public banner removed.');
            }
            catch (error)
            {
                showToast(`Could not remove the banner: ${error.message}`, { error: true });
            }
        });

        container.querySelector('#site-settings-form').addEventListener('submit', async (event) =>
        {
            event.preventDefault();
            const form = event.currentTarget;
            const button = form.querySelector('button[type="submit"]');
            const title = form.elements.title.value.trim();
            const bannerFile = form.elements.banner.files[0];
            setBusy(button, true, 'Saving…');

            try
            {
                if (!title)
                {
                    throw new Error('Enter a public site title.');
                }

                if (bannerFile)
                {
                    const validation = await validateImageFile(bannerFile);

                    if (!validation.valid)
                    {
                        throw new Error(validation.message);
                    }

                    const resized = await resizeImage(bannerFile);
                    await saveSetting('banner', resized.blob);
                }

                await saveSetting('title', title);
                showToast('Public site details saved.');
                updateUnpublishedChip();
                await renderSettings(container);
            }
            catch (error)
            {
                showToast(`Could not save site details: ${error.message}`, { error: true });
                setBusy(button, false);
            }
        });

        container.querySelector('#test-github-connection').addEventListener('click', async (event) =>
        {
            const button = event.currentTarget;
            const status = container.querySelector('#github-connection-status');
            setBusy(button, true, 'Testing…');
            status.classList.remove('status-error');

            try
            {
                const githubSettings = await getGithubSettings();
                status.textContent = await testGithubConnection(githubSettings);
            }
            catch (error)
            {
                status.textContent = error.message;
                status.classList.add('status-error');
            }
            finally
            {
                setBusy(button, false);
            }
        });

        container.querySelector('#change-password-form').addEventListener('submit', async (event) =>
        {
            event.preventDefault();
            const form = event.currentTarget;
            const button = form.querySelector('button[type="submit"]');

            if (form.elements.password.value !== form.elements.confirm.value)
            {
                showToast('The new passwords do not match.', { error: true });
                return;
            }

            setBusy(button, true, 'Changing…');

            try
            {
                await changePassword(form.elements.current.value, form.elements.password.value);
                showToast('Admin password changed.');
                form.reset();
            }
            catch (error)
            {
                showToast(`Could not change password: ${error.message}`, { error: true });
            }
            finally
            {
                setBusy(button, false);
            }
        });

        container.querySelector('#github-settings-form').addEventListener('submit', async (event) =>
        {
            event.preventDefault();
            const form = event.currentTarget;
            const button = form.querySelector('button[type="submit"]');
            const token = form.elements.token.value.trim();

            try
            {
                setBusy(button, true, 'Saving…');
                await saveGithubSettings({
                    owner: form.elements.owner.value.trim(),
                    repository: form.elements.repository.value.trim(),
                    branch: form.elements.branch.value.trim(),
                    siteFolder: form.elements.siteFolder.value.trim(),
                    autoPublish: form.elements.autoPublish.checked,
                    ...(token ? { token } : {})
                });

                if (!form.elements.autoPublish.checked)
                {
                    window.clearTimeout(appState.autoPublishTimer);
                    appState.autoPublishQueued = false;
                }

                showToast('GitHub publishing settings saved.');
                await renderSettings(container);
            }
            catch (error)
            {
                showToast(`Could not save GitHub settings: ${error.message}`, { error: true });
                setBusy(button, false);
            }
        });

        container.querySelector('#remove-github-token')?.addEventListener('click', async () =>
        {
            try
            {
                await saveGithubSettings({ token: '' });
                showToast('GitHub token removed from this browser.');
                await renderSettings(container);
            }
            catch (error)
            {
                showToast(`Could not remove the GitHub token: ${error.message}`, { error: true });
            }
        });
    }
    catch (error)
    {
        showPageError(container, error, () => renderSettings(container));
    }
}

// Renders export status, public URL controls, and publishing actions.
async function renderPublishPage(container)
{
    try
    {
        const [settings, status, data] = await Promise.all([
            getSettings(),
            getExportStatus(),
            getAllData()
        ]);
        const lastPublishAt = await getMeta('lastPublishAt');
        let estimateMarkup = '<p class="field-hint">Enter a public site URL to validate files and estimate their size.</p>';

        if (settings.public_url)
        {
            try
            {
                const estimate = await getPublishEstimate();
                const sizeMb = (estimate.totalBytes / (1024 * 1024)).toFixed(2);
                const sizeWarnings = [];

                if (estimate.oversizedFiles.length)
                {
                    sizeWarnings.push(`${estimate.oversizedFiles.length} file(s) are larger than 20 MB`);
                }

                if (estimate.totalBytes > 50 * 1024 * 1024)
                {
                    sizeWarnings.push('the total is larger than 50 MB');
                }

                estimateMarkup = `<p>Generated files: ${sizeMb} MB total. Only changed files are uploaded.</p>
                    ${sizeWarnings.length
                        ? `<p class="publish-size-warning" role="alert">${escapeHTML(sizeWarnings.join('; '))}. Consider compressing photos.</p>`
                        : ''}`;
            }
            catch (error)
            {
                estimateMarkup = `<p class="field-hint">${escapeHTML(error.message)}</p>`;
            }
        }

        const photoCount = data.photos.length;
        const folderSupported = Boolean(window.showDirectoryPicker);
        container.innerHTML = `
            <div class="page-heading">
                <div>
                    <h2>Export / Publish</h2>
                    <p>Generate static files for the public Vercel site.</p>
                </div>
            </div>
            <div class="settings-grid">
                <section class="setting-card">
                    <h3>Export status</h3>
                    <p><strong>${data.records.length.toLocaleString('en')}</strong> records ·
                        <strong>${photoCount.toLocaleString('en')}</strong> photos ·
                        <strong>${data.projects.length}</strong> projects</p>
                    <p>Last export: ${escapeHTML(status.lastExportAt ? formatDateTime(status.lastExportAt) : 'Never')}</p>
                    <p>${status.unpublishedCount.toLocaleString('en')}
                        ${status.unpublishedCount === 1 ? 'change' : 'changes'} not yet published.</p>
                    <p>Last GitHub publish: ${escapeHTML(lastPublishAt ? formatDateTime(lastPublishAt) : 'Never')}</p>
                </section>
                <section class="setting-card">
                    <h3>Public site URL</h3>
                    <form id="public-url-form" class="record-form">
                        <div class="field">
                            <label for="public-url">Public site URL</label>
                            <input id="public-url" name="public_url" type="url"
                                placeholder="https://solana-mag.vercel.app"
                                value="${escapeHTML(settings.public_url || '')}" required>
                            <span class="field-hint">Use the final public URL, without a specific page path.</span>
                        </div>
                        <div class="setting-actions">
                            <button class="button button-secondary" type="submit">Save URL</button>
                        </div>
                    </form>
                </section>
            </div>
            <div class="setting-card publish-actions">
                <h3>Publish to website</h3>
                <p>Commit all current public-site changes in one GitHub commit. Vercel usually updates in about 1 to 2 minutes.</p>
                ${estimateMarkup}
                <div class="table-actions">
                    <button class="button button-primary publish-now" type="button"
                        ${navigator.onLine && !appState.publishing ? '' : 'disabled'}>Publish to website</button>
                    <span class="publish-chip">${status.unpublishedCount.toLocaleString('en')} changes not yet published</span>
                </div>
                ${navigator.onLine ? '' : '<p class="field-hint" role="status">You are offline. Publishing is disabled.</p>'}
            </div>
            <div class="setting-card export-actions">
                <h3>Generate site files</h3>
                <p>Folder export writes records.json, images, and share pages into your selected <code>site</code> folder and removes obsolete generated files.</p>
                <div class="table-actions">
                    <button class="button button-primary" id="export-folder" type="button"
                        ${folderSupported ? '' : 'disabled'}>Export to folder</button>
                    <button class="button button-secondary" id="export-zip" type="button">Download ZIP</button>
                </div>
                ${folderSupported ? '' : '<p class="field-hint">Folder export is supported in Chrome and Edge. Use Download ZIP in this browser.</p>'}
                <p class="field-hint">Export to folder and Download ZIP remain available as backup options.</p>
            </div>
        `;

        container.querySelector('#public-url-form').addEventListener('submit', async (event) =>
        {
            event.preventDefault();
            const form = event.currentTarget;
            const button = form.querySelector('button[type="submit"]');
            const value = form.elements.public_url.value.trim();

            try
            {
                const url = new URL(value);

                if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
                {
                    throw new Error('Use a valid public HTTP or HTTPS site URL.');
                }

                setBusy(button, true, 'Saving…');
                await saveSetting('public_url', url.href.replace(/\/+$/, ''));
                showToast('Public site URL saved.');
                updateUnpublishedChip();
                await renderPublishPage(container);
            }
            catch (error)
            {
                showToast(`Could not save the URL: ${error.message}`, { error: true });
                setBusy(button, false);
            }
        });

        container.querySelector('#export-folder').addEventListener('click', async (event) =>
        {
            await runExport(exportToDirectory, event.currentTarget, container);
        });
        container.querySelector('#export-zip').addEventListener('click', async (event) =>
        {
            await runExport(downloadExportZip, event.currentTarget, container);
        });
        container.querySelector('.publish-now').addEventListener('click', async (event) =>
        {
            await runPublish(event.currentTarget, false);
        });
    }
    catch (error)
    {
        showPageError(container, error, () => renderPublishPage(container));
    }
}

// Runs one export method and refreshes the status after a successful export.
async function runExport(exportFunction, button, container)
{
    setBusy(button, true, 'Exporting…');

    try
    {
        const result = await exportFunction();
        showToast(`Export complete: ${result.recordCount} records and ${result.fileCount} files.`);
        updateUnpublishedChip();
        await renderPublishPage(container);
    }
    catch (error)
    {
        showToast(`Export failed: ${error.message}`, { error: true });
        setBusy(button, false);
    }
}

// Renders backup time, browser-only storage warning, and restore controls.
async function renderBackupPage(container)
{
    try
    {
        const [lastBackupAt, data] = await Promise.all([
            getBackupStatus(),
            getAllData()
        ]);
        const backupAge = lastBackupAt ? Date.now() - Date.parse(lastBackupAt) : Infinity;
        const isOld = !Number.isFinite(backupAge) || backupAge > 7 * 24 * 60 * 60 * 1000;
        container.innerHTML = `
            <div class="page-heading">
                <div>
                    <h2>Backup / Restore</h2>
                    <p>Keep a full ZIP backup somewhere safe.</p>
                </div>
            </div>
            <div class="setting-card">
                <p><strong>Your data lives only in this browser on this PC.</strong> Clearing browser data or losing this device may permanently remove records and photos. The password lock does not protect against someone who can access browser storage.</p>
                <p>Current data: ${data.records.length.toLocaleString('en')} records and ${data.photos.length.toLocaleString('en')} photos.</p>
                <p>Last backup: ${escapeHTML(lastBackupAt ? formatDateTime(lastBackupAt) : 'Never')}</p>
                ${isOld ? '<p class="backup-warning" role="alert">Your last backup is older than 7 days or has never been created. Download a new backup.</p>' : ''}
                <div class="table-actions">
                    <button class="button button-primary" id="download-backup" type="button">Download full backup</button>
                </div>
            </div>
            <div class="setting-card restore-card">
                <h3>Restore from backup</h3>
                <p>Restore replaces the records, projects, settings, photos, and banner currently stored in this browser. The current admin password is kept.</p>
                <div class="field">
                    <label for="restore-file">Backup ZIP file</label>
                    <input id="restore-file" type="file" accept=".zip,application/zip">
                </div>
                <div class="setting-actions">
                    <button class="button button-danger" id="restore-backup" type="button" disabled>Restore from backup</button>
                </div>
            </div>
        `;

        container.querySelector('#download-backup').addEventListener('click', async (event) =>
        {
            const button = event.currentTarget;
            setBusy(button, true, 'Preparing backup…');

            try
            {
                const result = await downloadFullBackup();
                showToast(`Backup downloaded with ${result.records} records and ${result.photos} photos.`);
                await renderBackupPage(container);
            }
            catch (error)
            {
                showToast(`Backup failed: ${error.message}`, { error: true });
                setBusy(button, false);
            }
        });

        const fileInput = container.querySelector('#restore-file');
        const restoreButton = container.querySelector('#restore-backup');
        fileInput.addEventListener('change', () =>
        {
            restoreButton.disabled = !fileInput.files.length;
        });
        restoreButton.addEventListener('click', async () =>
        {
            const file = fileInput.files[0];

            if (!file)
            {
                return;
            }

            const confirmed = await confirmDialog(
                'This replaces all records and settings currently stored in this browser. The current admin password will remain. Continue?',
                { title: 'Restore backup', confirmLabel: 'Restore' }
            );

            if (!confirmed)
            {
                return;
            }

            setBusy(restoreButton, true, 'Validating and restoring…');

            try
            {
                const result = await restoreFullBackup(file);
                appState.projects = await getProjects();
                showToast(`Restore complete: ${result.records} records and ${result.photos} photos.`);
                updateUnpublishedChip();
                await renderBackupPage(container);
            }
            catch (error)
            {
                showToast(`Restore failed: ${error.message}`, { error: true });
                setBusy(restoreButton, false);
            }
        });
    }
    catch (error)
    {
        showPageError(container, error, () => renderBackupPage(container));
    }
}

// Builds one mission or vision editor card.
function settingCard(key, label, value)
{
    return `
        <section class="setting-card">
            <h3>${escapeHTML(label)}</h3>
            <div class="field">
                <label for="setting-${escapeHTML(key)}">${escapeHTML(label)} statement</label>
                <textarea id="setting-${escapeHTML(key)}" name="${escapeHTML(key)}">${escapeHTML(value)}</textarea>
            </div>
            <div class="setting-actions">
                <button class="button button-primary" type="button" data-setting-save="${escapeHTML(key)}">
                    Save ${escapeHTML(label)}
                </button>
            </div>
        </section>
    `;
}

// Saves a mission or vision value from the dashboard.
async function saveSettingFromForm(button)
{
    const key = button.dataset.settingSave;
    const value = app.querySelector(`#setting-${CSS.escape(key)}`).value;
    setBusy(button, true, 'Saving…');

    try
    {
        await saveSetting(key, value);
        showToast(`${key === 'mission' ? 'Mission' : 'Vision'} saved.`);
        updateUnpublishedChip();
    }
    catch (error)
    {
        showToast(`Could not save ${key}: ${error.message}`, {
            error: true,
            retry: () => saveSettingFromForm(button)
        });
    }
    finally
    {
        setBusy(button, false);
    }
}

// Opens the dialog for editing project targets and manual values.
async function openTargetsModal(projects)
{
    const content = `
        <p class="field-hint">Enter a positive target. Leave manual value blank to use the record count.</p>
        <form id="targets-form">
            <div class="target-list">
                ${projects.map((project) => `
                    <div class="target-row" data-target-row="${escapeHTML(project.slug)}">
                        <span class="target-name">${escapeHTML(project.name)}</span>
                        <label class="field-label">
                            Target
                            <input name="target" type="number" min="1" max="2147483647" step="1" required
                                value="${Number(project.target)}" aria-label="${escapeHTML(project.name)} target">
                        </label>
                        <label class="field-label">
                            Manual value
                            <input name="manual" type="number" min="0" max="2147483647" step="1"
                                value="${project.manual_value === null ? '' : Number(project.manual_value)}"
                                aria-label="${escapeHTML(project.name)} manual value">
                        </label>
                    </div>
                `).join('')}
            </div>
            <p class="signin-error" id="target-error" role="alert"></p>
            <div class="modal-actions">
                <button class="button button-secondary" type="button" data-close>Cancel</button>
                <button class="button button-primary" type="submit" data-autofocus>Save targets</button>
            </div>
        </form>
    `;

    showModal('Edit project targets', content, {
        onReady(dialog, finish)
        {
            const form = dialog.querySelector('#targets-form');
            form.addEventListener('submit', async (event) =>
            {
                event.preventDefault();
                const errorField = dialog.querySelector('#target-error');
                const updated = projects.map((project) =>
                {
                    const row = dialog.querySelector(`[data-target-row="${CSS.escape(project.slug)}"]`);
                    const target = Number(row.querySelector('[name="target"]').value);
                    const manualText = row.querySelector('[name="manual"]').value.trim();
                    const manual = manualText === '' ? null : Number(manualText);

                    return {
                        slug: project.slug,
                        target,
                        manual_value: manual
                    };
                });
                const valid = updated.every((item) =>
                    Number.isInteger(item.target) &&
                    item.target > 0 &&
                    item.target <= 2147483647 &&
                    (item.manual_value === null ||
                        (Number.isInteger(item.manual_value) &&
                            item.manual_value >= 0 &&
                            item.manual_value <= 2147483647)));

                if (!valid)
                {
                    errorField.textContent = 'Targets must be positive whole numbers; manual values must be zero or higher.';
                    return;
                }

                const submit = form.querySelector('button[type="submit"]');
                setBusy(submit, true, 'Saving…');

                try
                {
                    await updateProjectTargets(updated);
                    finish(true);
                    updateUnpublishedChip();
                    await renderHome(app.querySelector('#page-content'));
                    showToast('Project targets updated.');
                }
                catch (error)
                {
                    setBusy(submit, false);
                    errorField.textContent = `Could not save targets: ${error.message}`;
                }
            });
        }
    });
}

// Renders one searchable and paginated project record list.
async function renderProjectPage(container, slug)
{
    const project = appState.projects.find((item) => item.slug === slug);
    const page = appState.projectPages.get(slug) || 1;
    const search = appState.projectSearches.get(slug) || '';

    try
    {
        const result = await getRecordPage(slug, page, search);
        const maxPage = Math.max(1, Math.ceil(result.total / result.pageSize));

        if (page > maxPage)
        {
            appState.projectPages.set(slug, maxPage);
            await renderProjectPage(container, slug);
            return;
        }

        container.innerHTML = `
            <div class="project-header">
                <div>
                    <h2>${escapeHTML(project.name)}</h2>
                    <p>${result.total.toLocaleString('en')} ${result.total === 1 ? 'record' : 'records'}</p>
                </div>
                <a class="button button-gold" href="#/record/new?project=${encodeURIComponent(slug)}">
                    <span aria-hidden="true">+</span> Encode a record
                </a>
            </div>
            <div class="search-row">
                <label class="search-field">
                    ${icon('search')}
                    <input class="search-input" id="record-search" type="search"
                        placeholder="Search activity, location, date (YYYY-MM-DD), or remarks"
                        value="${escapeHTML(search)}" aria-label="Search records">
                </label>
            </div>
            ${result.records.length ? recordsTable(result.records) : `
                <div class="empty-state">${search ? 'No matching records.' : 'No records yet.'}</div>
            `}
            ${result.total > result.pageSize ? `
                <div class="pagination">
                    <span>Page ${page} of ${maxPage}</span>
                    <div class="pagination-controls">
                        <button class="button button-secondary button-small" id="previous-page" type="button"
                            ${page <= 1 ? 'disabled' : ''}>Previous</button>
                        <button class="button button-secondary button-small" id="next-page" type="button"
                            ${page >= maxPage ? 'disabled' : ''}>Next</button>
                    </div>
                </div>
            ` : ''}
        `;

        const searchField = container.querySelector('#record-search');
        let searchTimer;

        searchField.addEventListener('input', () =>
        {
            window.clearTimeout(searchTimer);
            searchTimer = window.setTimeout(async () =>
            {
                appState.projectSearches.set(slug, searchField.value.trim());
                appState.projectPages.set(slug, 1);
                await renderProjectPage(container, slug);
                const replacement = container.querySelector('#record-search');
                replacement?.focus();
                replacement?.setSelectionRange(replacement.value.length, replacement.value.length);
            }, 250);
        });

        container.querySelector('#previous-page')?.addEventListener('click', async () =>
        {
            appState.projectPages.set(slug, page - 1);
            await renderProjectPage(container, slug);
        });
        container.querySelector('#next-page')?.addEventListener('click', async () =>
        {
            appState.projectPages.set(slug, page + 1);
            await renderProjectPage(container, slug);
        });
        container.querySelectorAll('[data-record-action]').forEach((button) =>
        {
            button.addEventListener('click', () => handleRecordAction(button, slug));
        });
    }
    catch (error)
    {
        showPageError(container, error, () => renderProjectPage(container, slug));
    }
}

// Builds the escaped record table markup.
function recordsTable(records)
{
    return `
        <div class="table-wrap">
            <table class="data-table">
                <thead>
                    <tr>
                        <th scope="col">Cover</th>
                        <th scope="col">Date</th>
                        <th scope="col">Activity type</th>
                        <th scope="col">Location</th>
                        <th scope="col">Photos</th>
                        <th scope="col">Actions</th>
                    </tr>
                </thead>
                <tbody>
                    ${records.map((record) => `
                        <tr>
                            <td>
                                ${record.photos[0] ? `
                                    <img class="cover-thumb" src="${escapeHTML(record.photos[0].url)}"
                                        alt="Cover photo for ${escapeHTML(record.activity_type)}" loading="lazy">
                                ` : '<span aria-label="No cover photo">—</span>'}
                            </td>
                            <td>${escapeHTML(formatDate(record.activity_date))}</td>
                            <td>${escapeHTML(record.activity_type)}</td>
                            <td>${escapeHTML(record.location)}</td>
                            <td>${record.photos.length}</td>
                            <td>
                                <div class="table-actions">
                                    <button class="button button-secondary button-small" type="button"
                                        data-record-action="view" data-id="${escapeHTML(record.id)}">View</button>
                                    <button class="button button-secondary button-small" type="button"
                                        data-record-action="edit" data-id="${escapeHTML(record.id)}">Edit</button>
                                    <button class="button button-danger button-small" type="button"
                                        data-record-action="delete" data-id="${escapeHTML(record.id)}">Delete</button>
                                </div>
                            </td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>
    `;
}

// Opens, edits, or deletes the selected record.
async function handleRecordAction(button, slug)
{
    const recordId = button.dataset.id;
    const action = button.dataset.recordAction;

    if (action === 'view')
    {
        window.location.hash = `#/record/${encodeURIComponent(recordId)}`;
        return;
    }

    if (action === 'edit')
    {
        window.location.hash = `#/record/${encodeURIComponent(recordId)}/edit`;
        return;
    }

    const confirmed = await confirmDialog(
        'Delete this record and all of its photos? This cannot be undone.',
        { title: 'Delete record', confirmLabel: 'Delete' }
    );

    if (!confirmed)
    {
        return;
    }

    setBusy(button, true, 'Deleting…');

    try
    {
        await deleteRecord(recordId);
        showToast('Record and photos deleted.');
        updateUnpublishedChip();
        await scheduleAutoPublish();
        await renderProjectPage(app.querySelector('#page-content'), slug);
    }
    catch (error)
    {
        setBusy(button, false);
        showToast(`Could not delete record: ${error.message}`, {
            error: true,
            retry: () => handleRecordAction(button, slug)
        });
    }
}

// Loads the project and renders a new or existing record form.
async function renderRecordForm(container, route)
{
    const isEdit = route.name === 'edit-record';
    let record = null;

    try
    {
        if (isEdit)
        {
            record = await getRecord(route.id);
        }

        const slug = isEdit ? record.project : route.slug;
        const project = appState.projects.find((item) => item.slug === slug);

        if (!project)
        {
            throw new Error('The selected project could not be found.');
        }

        const [activityTypes, locations] = await Promise.all([
            getSuggestions('activity_type'),
            getSuggestions('location')
        ]);
        container.innerHTML = recordFormMarkup(project, record, activityTypes, locations);
        setupRecordForm(container, project, record);
    }
    catch (error)
    {
        showPageError(container, error, () => renderRecordForm(container, route));
    }
}

// Returns today's date in the local time zone.
function localToday()
{
    const now = new Date();
    const offset = now.getTimezoneOffset();
    return new Date(now.getTime() - offset * 60000).toISOString().slice(0, 10);
}

// Builds the escaped record form markup.
function recordFormMarkup(project, record, activityTypes, locations)
{
    const activityListId = 'activity-type-options';
    const locationListId = 'location-options';

    return `
        <div class="page-heading">
            <div>
                <h2>${record ? 'Edit record' : 'Encode a record'}</h2>
                <p>${escapeHTML(project.name)}</p>
            </div>
        </div>
        <form class="record-form" id="record-form" novalidate>
            <div class="form-grid">
                <div class="field">
                    <label for="activity-date">Date of Activity <span aria-hidden="true">*</span></label>
                    <input id="activity-date" name="activity_date" type="date"
                        value="${escapeHTML(record?.activity_date || localToday())}" required>
                </div>
                <div class="field">
                    <label for="activity-type">Activity Type <span aria-hidden="true">*</span></label>
                    <input id="activity-type" name="activity_type" type="text" list="${activityListId}"
                        value="${escapeHTML(record?.activity_type || '')}" required>
                    <datalist id="${activityListId}">
                        ${activityTypes.map((value) => `<option value="${escapeHTML(value)}"></option>`).join('')}
                        <option value="Police Visibility"></option>
                        <option value="Lecture"></option>
                        <option value="Meeting"></option>
                        <option value="Education and Information Campaign"></option>
                    </datalist>
                </div>
                <div class="field field-full">
                    <label for="activity-location">Location <span aria-hidden="true">*</span></label>
                    <input id="activity-location" name="location" type="text" list="${locationListId}"
                        value="${escapeHTML(record?.location || '')}" required>
                    <datalist id="${locationListId}">
                        ${locations.map((value) => `<option value="${escapeHTML(value)}"></option>`).join('')}
                    </datalist>
                </div>
                <div class="field field-full">
                    <label for="record-remarks">Remarks</label>
                    <textarea id="record-remarks" name="remarks" class="record-remarks"
                        placeholder="Add detailed notes, observations, or outcomes…">${escapeHTML(record?.remarks || '')}</textarea>
                    <span class="field-hint">No text-length limit. Line breaks and emoji are preserved.</span>
                </div>
            </div>
            <section class="field" aria-labelledby="photos-heading">
                <span class="field-label" id="photos-heading">Photos <span aria-hidden="true">*</span></span>
                <input id="photo-input" type="file" accept="image/jpeg,image/png,image/webp" multiple hidden>
                <div class="drop-zone" id="drop-zone" role="button" tabindex="0"
                    aria-label="Choose photos or drop JPG, PNG, or WebP images here">
                    ${icon('upload')}
                    <strong>Drag photos here or browse</strong>
                    <span>JPG, PNG, or WebP · 1 to 10 photos</span>
                    <button class="button button-secondary button-small" type="button" id="browse-photos">
                        Browse images
                    </button>
                </div>
                <div class="photo-toolbar">
                    <span class="photo-count" id="photo-count">0 / 10 photos</span>
                    <span class="photo-limit-message" id="photo-limit-message"></span>
                </div>
                <div class="photo-grid" id="photo-grid"></div>
                <div class="upload-progress" id="upload-progress" role="progressbar"
                    aria-label="Photo upload progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
                    <span></span>
                </div>
                <p class="signin-error" id="form-error" role="alert"></p>
            </section>
            <div class="form-actions">
                <a class="button button-secondary" id="cancel-record" href="#/project/${encodeURIComponent(project.slug)}">
                    Cancel
                </a>
                <button class="button button-primary" id="save-record" type="submit">Save record</button>
            </div>
        </form>
    `;
}

// Connects form, photo, validation, and save behavior.
function setupRecordForm(container, project, record)
{
    const form = container.querySelector('#record-form');
    const photoInput = container.querySelector('#photo-input');
    const dropZone = container.querySelector('#drop-zone');
    const photoGrid = container.querySelector('#photo-grid');
    const photoCount = container.querySelector('#photo-count');
    const limitMessage = container.querySelector('#photo-limit-message');
    const errorField = container.querySelector('#form-error');
    const remarks = form.elements.remarks;
    const photoItems = (record?.photos || []).map((photo) => ({
        ...photo,
        previewUrl: photo.url
    }));

    appState.dirty = false;
    appState.saving = false;

    const markDirty = () =>
    {
        appState.dirty = true;
    };

    form.addEventListener('input', markDirty);
    form.addEventListener('change', markDirty);

    const autoGrow = () =>
    {
        remarks.style.height = 'auto';
        remarks.style.height = `${Math.max(170, remarks.scrollHeight)}px`;
    };

    remarks.addEventListener('input', autoGrow);
    autoGrow();

    const renderPhotoItems = () =>
    {
        const atLimit = photoItems.length >= 10;
        photoCount.textContent = `${photoItems.length} / 10 photos`;
        limitMessage.textContent = atLimit ? 'Maximum reached. Remove a photo to add another.' : '';
        photoInput.disabled = atLimit;
        container.querySelector('#browse-photos').disabled = atLimit;
        dropZone.setAttribute('aria-disabled', String(atLimit));
        dropZone.classList.toggle('is-disabled', atLimit);
        photoGrid.innerHTML = photoItems.map((photo, index) => `
            <article class="photo-item">
                <img src="${escapeHTML(photo.previewUrl)}" alt="Photo ${index + 1} preview">
                <span class="photo-item-label">${index === 0 ? 'Cover photo' : `Photo ${index + 1}`}</span>
                <div class="photo-item-controls">
                    <button type="button" data-photo-action="up" data-index="${index}"
                        aria-label="Move photo ${index + 1} earlier" ${index === 0 ? 'disabled' : ''}>↑</button>
                    <button type="button" data-photo-action="down" data-index="${index}"
                        aria-label="Move photo ${index + 1} later" ${index === photoItems.length - 1 ? 'disabled' : ''}>↓</button>
                    <button type="button" class="remove-photo" data-photo-action="remove" data-index="${index}"
                        aria-label="Remove photo ${index + 1}">×</button>
                </div>
            </article>
        `).join('');

        photoGrid.querySelectorAll('[data-photo-action]').forEach((button) =>
        {
            button.addEventListener('click', () =>
            {
                const index = Number(button.dataset.index);
                const action = button.dataset.photoAction;

                if (action === 'remove')
                {
                    const removed = photoItems.splice(index, 1)[0];
                    revokePreviewUrl(removed.previewUrl);
                }
                else
                {
                    const nextIndex = action === 'up' ? index - 1 : index + 1;
                    [photoItems[index], photoItems[nextIndex]] = [photoItems[nextIndex], photoItems[index]];
                }

                markDirty();
                renderPhotoItems();
            });
        });
    };

    const processFiles = async (files) =>
    {
        const incoming = Array.from(files);

        if (!incoming.length)
        {
            return;
        }

        if (photoItems.length >= 10)
        {
            showToast('Maximum 10 photos per record. Remove a photo before adding another.', { error: true });
            return;
        }

        for (const file of incoming)
        {
            if (photoItems.length >= 10)
            {
                showToast('Maximum 10 photos per record. Remaining files were not added.', { error: true });
                break;
            }

            let validation;

            try
            {
                validation = await validateImageFile(file);
            }
            catch (error)
            {
                showToast(`${file.name}: could not read this file (${error.message}).`, { error: true });
                continue;
            }

            if (!validation.valid)
            {
                showToast(validation.message, { error: true });
                continue;
            }

            try
            {
                const resized = await resizeImage(file);
                photoItems.push({
                    ...resized,
                    previewUrl: createPreviewUrl(resized.blob)
                });
                markDirty();
            }
            catch (error)
            {
                showToast(error.message, { error: true });
            }
        }

        renderPhotoItems();
        photoInput.value = '';
    };

    container.querySelector('#browse-photos').addEventListener('click', () => photoInput.click());
    dropZone.addEventListener('click', (event) =>
    {
        if (photoItems.length >= 10)
        {
            showToast('Maximum 10 photos per record. Remove a photo before adding another.', { error: true });
            return;
        }

        if (!event.target.closest('button'))
        {
            photoInput.click();
        }
    });
    dropZone.addEventListener('keydown', (event) =>
    {
        if ((event.key === 'Enter' || event.key === ' ') && event.target === dropZone)
        {
            event.preventDefault();
            photoInput.click();
        }
    });
    photoInput.addEventListener('change', () => processFiles(photoInput.files));
    dropZone.addEventListener('dragover', (event) =>
    {
        event.preventDefault();
        dropZone.classList.add('drag-over');
    });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
    dropZone.addEventListener('drop', (event) =>
    {
        event.preventDefault();
        dropZone.classList.remove('drag-over');
        processFiles(event.dataTransfer.files);
    });
    container.querySelector('#cancel-record').addEventListener('click', (event) =>
    {
        if (appState.dirty)
        {
            event.preventDefault();
            confirmDialog('Discard your unsaved changes?', {
                title: 'Leave without saving',
                confirmLabel: 'Discard changes'
            }).then((confirmed) =>
            {
                if (confirmed)
                {
                    appState.dirty = false;
                    window.location.hash = `#/project/${encodeURIComponent(project.slug)}`;
                }
            });
        }
    });

    form.addEventListener('submit', async (event) =>
    {
        event.preventDefault();
        errorField.textContent = '';
        const formData = new FormData(form);
        const requiredValues = [
            formData.get('activity_date'),
            formData.get('activity_type')?.toString().trim(),
            formData.get('location')?.toString().trim()
        ];

        if (requiredValues.some((value) => !value))
        {
            errorField.textContent = 'Date, activity type, and location are required.';
            form.reportValidity();
            return;
        }

        if (photoItems.length < 1 || photoItems.length > 10)
        {
            errorField.textContent = 'Add between 1 and 10 photos before saving.';
            photoCount.focus?.();
            return;
        }

        const payload = {
            project: project.slug,
            activity_date: formData.get('activity_date'),
            activity_type: formData.get('activity_type').toString().trim(),
            location: formData.get('location').toString().trim(),
            remarks: formData.get('remarks').toString()
        };

        if (record)
        {
            payload.id = record.id;
        }

        const saveButton = form.querySelector('#save-record');
        const progress = form.querySelector('#upload-progress');
        const progressFill = progress.querySelector('span');
        setBusy(saveButton, true, 'Saving…');
        progress.classList.add('visible');
        appState.saving = true;

        try
        {
            await saveRecord(payload, photoItems, (fraction) =>
            {
                const percent = Math.round(fraction * 100);
                progressFill.style.width = `${percent}%`;
                progress.setAttribute('aria-valuenow', String(percent));
            });
            appState.dirty = false;
            for (const photo of photoItems)
            {
                revokePreviewUrl(photo.previewUrl);
            }
            showToast('Record saved successfully.');

            updateUnpublishedChip();
            await scheduleAutoPublish();
            window.location.hash = `#/project/${encodeURIComponent(project.slug)}`;
        }
        catch (error)
        {
            errorField.textContent = `Could not save the record: ${error.message}`;
            progress.classList.remove('visible');
            showToast(`Could not save the record: ${error.message}`, {
                error: true,
                retry: () => form.requestSubmit()
            });
        }
        finally
        {
            appState.saving = false;
            if (document.body.contains(saveButton))
            {
                setBusy(saveButton, false);
            }
        }
    });

    renderPhotoItems();
}

// Renders record fields and opens its photos in the lightbox.
async function renderRecordView(container, recordId)
{
    try
    {
        const record = await getRecord(recordId);
        const project = appState.projects.find((item) => item.slug === record.project);
        const photoButtons = record.photos.map((photo, index) => `
            <button type="button" data-photo-index="${index}" aria-label="Open photo ${index + 1}">
                <img src="${escapeHTML(photo.url)}" alt="Record photo ${index + 1}" loading="lazy">
            </button>
        `).join('');

        container.innerHTML = `
            <div class="page-heading">
                <div>
                    <h2>Record details</h2>
                    <p>${escapeHTML(project?.name || record.project)}</p>
                </div>
                <div class="table-actions">
                    <a class="button button-secondary" href="#/project/${encodeURIComponent(record.project)}">Back to project</a>
                    <a class="button button-primary" href="#/record/${encodeURIComponent(record.id)}/edit">Edit record</a>
                </div>
            </div>
            <div class="record-detail">
                <div class="detail-grid">
                    <div class="detail-item"><strong>Date of Activity</strong>${escapeHTML(formatDate(record.activity_date))}</div>
                    <div class="detail-item"><strong>Activity Type</strong>${escapeHTML(record.activity_type)}</div>
                    <div class="detail-item"><strong>Location</strong>${escapeHTML(record.location)}</div>
                    <div class="detail-item"><strong>Photos</strong>${record.photos.length}</div>
                    <div class="detail-item"><strong>Created</strong>${escapeHTML(formatDateTime(record.created_at))}</div>
                    <div class="detail-item"><strong>Last Updated</strong>${escapeHTML(formatDateTime(record.updated_at))}</div>
                </div>
                <section class="detail-item">
                    <strong>Remarks</strong>
                    <div class="detail-remarks">${escapeHTML(record.remarks || '—')}</div>
                </section>
                <section>
                    <h3>Photos</h3>
                    <div class="detail-photo-grid">${photoButtons}</div>
                </section>
            </div>
        `;
        container.querySelectorAll('[data-photo-index]').forEach((button) =>
        {
            button.addEventListener('click', () =>
            {
                showLightbox(record.photos, Number(button.dataset.photoIndex));
            });
        });
    }
    catch (error)
    {
        showPageError(container, error, () => renderRecordView(container, recordId));
    }
}

// Initializes IndexedDB and selects password setup, sign-in, or the admin shell.
async function initialize()
{
    try
    {
        if (!(await hasAdminPassword()))
        {
            renderPasswordSetup();
            return;
        }

        if (!isUnlocked())
        {
            renderSignIn();
            return;
        }

        appState.user = { name: 'Local admin' };
        startInactivityLock(() =>
        {
            appState.user = null;
            appState.dirty = false;
            renderSignIn('Locked after 15 minutes of inactivity. Sign in again.');
        });
        await renderAuthenticated();

        if (!navigator.onLine)
        {
            handleOffline().catch((error) =>
            {
                showToast(`Could not check queued publishing: ${error.message}`, { error: true });
            });
        }
    }
    catch (error)
    {
        renderSignIn(`Could not open local admin data: ${error.message}`);
    }
}

// Handles hash navigation and protects unsaved forms from accidental exit.
window.addEventListener('hashchange', async () =>
{
    if (appState.ignoreHashChange)
    {
        appState.ignoreHashChange = false;
        appState.previousHash = window.location.hash;
        return;
    }

    if (appState.dirty && !appState.saving && !appState.hashPromptOpen)
    {
        appState.hashPromptOpen = true;
        const confirmed = await confirmDialog('You have unsaved changes. Leave this page?', {
            title: 'Unsaved changes',
            confirmLabel: 'Leave page'
        });
        appState.hashPromptOpen = false;

        if (!confirmed)
        {
            appState.ignoreHashChange = true;
            window.location.hash = appState.previousHash || '#/home';
            return;
        }

        appState.dirty = false;
    }

    appState.previousHash = window.location.hash;

    if (appState.user && isUnlocked())
    {
        await renderAuthenticated();
    }
});

window.addEventListener('beforeunload', (event) =>
{
    if (appState.dirty && !appState.saving)
    {
        event.preventDefault();
        event.returnValue = '';
    }
});

window.addEventListener('offline', () =>
{
    handleOffline().catch((error) =>
    {
        showToast(`Could not check queued publishing: ${error.message}`, { error: true });
    });
});
window.addEventListener('online', () =>
{
    handleOnline().catch((error) =>
    {
        showToast(`Could not resume publishing: ${error.message}`, { error: true });
    });
});

initialize();
