import { getMeta, setMeta } from './db.js';

const FAILURE_COUNT_KEY = 'solana-mag-login-failures';
const LOCK_UNTIL_KEY = 'solana-mag-login-lock-until';
const MAX_FAILURES = 5;
const LOCK_DURATION_MS = 60 * 1000;
const INACTIVITY_LIMIT_MS = 15 * 60 * 1000;

let unlocked = false;
let inactivityTimer = 0;
let lockCallback = null;

// Returns whether a password has been set up on this browser.
export async function hasAdminPassword()
{
    return Boolean(await getMeta('passwordHash'));
}

// Creates the first password using a random salt and SHA-256 digest.
export async function setAdminPassword(password)
{
    validatePassword(password);

    if (await hasAdminPassword())
    {
        throw new Error('An admin password is already configured.');
    }

    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await hashPassword(password, salt);
    await setMeta('passwordSalt', bytesToBase64(salt));
    await setMeta('passwordHash', hash);
    unlocked = true;
    clearFailureCount();
}

// Verifies the local password and applies the five-attempt cooldown.
export async function signIn(password)
{
    const lockUntil = Number(sessionStorage.getItem(LOCK_UNTIL_KEY) || 0);

    if (lockUntil > Date.now())
    {
        throw new Error(`Please wait ${Math.ceil((lockUntil - Date.now()) / 1000)} seconds before trying again.`);
    }

    const storedHash = await getMeta('passwordHash');
    const storedSalt = await getMeta('passwordSalt');

    if (!storedHash || !storedSalt)
    {
        throw new Error('Set up an admin password before signing in.');
    }

    const candidate = await hashPassword(password, base64ToBytes(storedSalt));

    if (!constantTimeEqual(candidate, storedHash))
    {
        const failures = Number(sessionStorage.getItem(FAILURE_COUNT_KEY) || 0) + 1;
        sessionStorage.setItem(FAILURE_COUNT_KEY, String(failures));

        if (failures >= MAX_FAILURES)
        {
            sessionStorage.setItem(LOCK_UNTIL_KEY, String(Date.now() + LOCK_DURATION_MS));
            sessionStorage.removeItem(FAILURE_COUNT_KEY);
        }

        throw new Error('Incorrect password.');
    }

    clearFailureCount();
    unlocked = true;
}

// Signs out and cancels the inactivity timer.
export function signOut()
{
    unlocked = false;
    stopInactivityLock();
}

// Returns whether the current tab has an unlocked admin session.
export function isUnlocked()
{
    return unlocked;
}

// Returns the remaining login cooldown in milliseconds.
export function getLockRemaining()
{
    const lockUntil = Number(sessionStorage.getItem(LOCK_UNTIL_KEY) || 0);
    return Math.max(0, lockUntil - Date.now());
}

// Changes the password after verifying the current password.
export async function changePassword(currentPassword, newPassword)
{
    const storedHash = await getMeta('passwordHash');
    const storedSalt = await getMeta('passwordSalt');
    const currentHash = await hashPassword(currentPassword, base64ToBytes(storedSalt));

    if (!constantTimeEqual(currentHash, storedHash))
    {
        throw new Error('Current password is incorrect.');
    }

    validatePassword(newPassword);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await hashPassword(newPassword, salt);
    await setMeta('passwordSalt', bytesToBase64(salt));
    await setMeta('passwordHash', hash);
}

// Starts the 15-minute inactivity lock and invokes its callback on expiry.
export function startInactivityLock(onLock)
{
    stopInactivityLock();
    lockCallback = onLock;
    resetInactivityTimer();
    for (const eventName of ['pointerdown', 'keydown', 'touchstart', 'click'])
    {
        document.addEventListener(eventName, resetInactivityTimer, { passive: true });
    }
}

// Stops inactivity tracking and removes its event listeners.
export function stopInactivityLock()
{
    window.clearTimeout(inactivityTimer);
    for (const eventName of ['pointerdown', 'keydown', 'touchstart', 'click'])
    {
        document.removeEventListener(eventName, resetInactivityTimer);
    }

    lockCallback = null;
}

// Resets the inactivity timer after user activity.
function resetInactivityTimer()
{
    if (!unlocked)
    {
        return;
    }

    window.clearTimeout(inactivityTimer);
    inactivityTimer = window.setTimeout(() =>
    {
        const onLock = lockCallback;
        signOut();

        if (onLock)
        {
            onLock();
        }
    }, INACTIVITY_LIMIT_MS);
}

// Validates the minimum password requirement.
function validatePassword(password)
{
    if (typeof password !== 'string' || password.length < 8)
    {
        throw new Error('Choose a password with at least 8 characters.');
    }
}

// Hashes a password and salt together using the browser Web Crypto API.
async function hashPassword(password, salt)
{
    const passwordBytes = new TextEncoder().encode(password);
    const input = new Uint8Array(salt.length + passwordBytes.length);
    input.set(salt);
    input.set(passwordBytes, salt.length);
    const digest = await crypto.subtle.digest('SHA-256', input);
    return bytesToBase64(new Uint8Array(digest));
}

// Converts bytes to a base64 string.
function bytesToBase64(bytes)
{
    return btoa(String.fromCharCode(...bytes));
}

// Converts a base64 string back to bytes.
function base64ToBytes(value)
{
    return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

// Compares encoded hashes without returning on the first differing byte.
function constantTimeEqual(first, second)
{
    if (typeof first !== 'string' || typeof second !== 'string' || first.length !== second.length)
    {
        return false;
    }

    let difference = 0;

    for (let index = 0; index < first.length; index += 1)
    {
        difference |= first.charCodeAt(index) ^ second.charCodeAt(index);
    }

    return difference === 0;
}

// Clears failed sign-in tracking after successful authentication.
function clearFailureCount()
{
    sessionStorage.removeItem(FAILURE_COUNT_KEY);
    sessionStorage.removeItem(LOCK_UNTIL_KEY);
}
