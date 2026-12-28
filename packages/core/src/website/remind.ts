const REMIND_DAYS = 30;
const REMIND_DAYS_SHORT = 7;

/** So many days before its end Home names a key that was made for `days`. One for 30 days would be there from the start. */
export const remindDays = (days: number): number => (days <= REMIND_DAYS ? REMIND_DAYS_SHORT : REMIND_DAYS);
