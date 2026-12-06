/**
 * Timezone contract.
 *
 * The deterministic travel engine treats YYYY-MM-DD as a calendar date, but
 * uses `new Date("YYYY-MM-DDT00:00:00")` together with `toISOString()` in a
 * few places. In any timezone east of UTC that combination shifts the date one
 * day backwards. The backend therefore pins the process to UTC so calendar
 * dates never move. npm scripts also set TZ=UTC for the same reason.
 */
process.env.TZ = 'UTC';
