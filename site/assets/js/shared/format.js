// Formats an ISO date for the English-language interface.
export function formatDate(value, options = {})
{
    if (!value)
    {
        return '—';
    }

    const parsed = new Date(`${value}T00:00:00`);

    if (Number.isNaN(parsed.getTime()))
    {
        return value;
    }

    return new Intl.DateTimeFormat('en', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        ...options
    }).format(parsed);
}

// Formats an ISO date-time for the English-language interface.
export function formatDateTime(value)
{
    if (!value)
    {
        return '—';
    }

    const parsed = new Date(value);

    if (Number.isNaN(parsed.getTime()))
    {
        return value;
    }

    return new Intl.DateTimeFormat('en', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit'
    }).format(parsed);
}
