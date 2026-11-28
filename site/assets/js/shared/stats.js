import { escapeHTML } from './escape.js';

// Calculates average project progress toward its target.
export function calculateAccomplishment(projects)
{
    if (!projects.length)
    {
        return {
            average: 0,
            label: 'Behind',
            items: []
        };
    }

    const items = projects.map((project) =>
    {
        const target = Math.max(1, Number(project.target) || 1);
        const value = Math.max(0, Number(project.value) || 0);

        return {
            ...project,
            progress: Math.min(value / target, 1)
        };
    });
    const average = items.reduce((total, item) => total + item.progress, 0) / items.length;
    const percentage = Math.round(average * 100);

    return {
        average,
        percentage,
        label: average >= 0.8
            ? 'On Track'
            : average >= 0.5
                ? 'Needs Attention'
                : 'Behind',
        items
    };
}

// Renders the total accomplishment donut and status label.
export function renderDonut(projects)
{
    const stats = calculateAccomplishment(projects);
    const radius = 72;
    const circumference = 2 * Math.PI * radius;
    const dash = circumference * stats.average;
    const percentage = stats.percentage || 0;

    return `
        <div class="donut-wrap" role="img" aria-label="Total accomplishment ${percentage} percent, ${escapeHTML(stats.label)}">
            <svg class="donut-chart" viewBox="0 0 180 180" aria-hidden="true">
                <circle class="donut-track" cx="90" cy="90" r="${radius}"></circle>
                <circle class="donut-progress" cx="90" cy="90" r="${radius}"
                    stroke-dasharray="${dash} ${circumference}"></circle>
                <text x="90" y="86" text-anchor="middle" class="donut-value">${percentage}%</text>
                <text x="90" y="108" text-anchor="middle" class="donut-caption">ACCOMPLISHED</text>
            </svg>
        </div>
        <span class="status-pill status-${stats.label.toLowerCase().replace(/\s+/g, '-')}">
            ${escapeHTML(stats.label)}
        </span>
    `;
}
