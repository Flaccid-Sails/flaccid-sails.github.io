export class WarcraftLogsQuotaError extends Error {
    constructor() {
        super('Warcraft Logs rate limit reached. Retry after the quota resets.');
    }
}

// Inspect only errors returned by the actual data requests. GraphQL can
// include a limit error alongside partial data, even on a successful HTTP response.
export function isQuotaError(error) {
    const code = error?.extensions?.code ?? error?.code;
    const message = typeof error === 'string' ? error : error?.message;
    const status = error?.extensions?.http?.status ?? error?.extensions?.status ?? error?.status;
    return Number(code) === 429 || Number(status) === 429 ||
        /rate[ _-]?limit|quota|too many requests|throttled/i.test(`${code} ${message}`) ||
        /(?:exhausted|exceeded|out of|not enough|insufficient).*points|points.*(?:limit|exhausted|exceeded)/i.test(message);
}
