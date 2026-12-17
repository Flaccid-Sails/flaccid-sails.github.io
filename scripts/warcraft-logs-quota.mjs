// Include usage on existing requests. WCL reports the current request separately
// from the hourly counters, and database points also consume application points.
export const usageFields = `rateLimitData {
    limitPerHour pointsSpentThisHour databaseLimitPerHour databasePointsSpentThisHour currentRequest
}`;

export function raidBudget() {
    let remaining, databaseRemaining;
    let calls = 0, used = 0, databaseUsed = 0;
    function balance(limit, spent, current, runTotal) {
        if (!Number.isFinite(limit) || !Number.isFinite(spent)) return;
        // Two scheduled collections per hour. Keep a 10% reserve, even if
        // another client spends points or the hour resets during collection.
        return Math.floor(Math.min(limit * 0.45 - runTotal, limit * 0.9 - spent - current));
    }
    return {
        record(usage) {
            calls++;
            const { total = 1, database = 0 } = usage?.currentRequest ?? {};
            used += total;
            databaseUsed += database;
            remaining = balance(usage?.limitPerHour, usage?.pointsSpentThisHour, total, used);
            databaseRemaining = balance(usage?.databaseLimitPerHour, usage?.databasePointsSpentThisHour, database, databaseUsed);
        },
        canSpend(points, database = 0) {
            return (remaining === undefined || remaining >= points) &&
                (!database || databaseRemaining === undefined || databaseRemaining >= database);
        },
        get profileBatchSize() {
            // A zone lookup cost 5 points in the Forever API. Allow a margin
            // for the query itself, then recheck both limits after each batch.
            if (!Number.isFinite(remaining) || !Number.isFinite(databaseRemaining)) return 0;
            return Math.max(0, Math.min(5, Math.floor((Math.min(remaining, databaseRemaining) - 2) / 5)));
        },
        get summary() {
            if (remaining === undefined || databaseRemaining === undefined) return `${calls} GraphQL requests. Quota unavailable.`;
            return `${calls} GraphQL requests, ${used.toFixed(2)} points including ${databaseUsed} database points. ` +
                `Remaining collection budget: ${remaining} points, ${databaseRemaining} database points.`;
        },
    };
}
