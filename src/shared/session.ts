/** Hours an unused sign-in lasts; the server and the settings page share the list. */
export const SESSION_HOURS = [1, 6, 12, 24, 72, 168, 720];

/** Anything else, such as a value from an edited backup, means a day. */
export const cleanSessionHours = (value: unknown) => (SESSION_HOURS.includes(Number(value)) ? Number(value) : 24);
