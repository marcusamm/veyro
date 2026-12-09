export const calendarListPath = '/api/calendar';
export const calendarSavePath = '/api/calendar/events';
export const calendarId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export const calendarDeletePath = new RegExp('^/api/calendar/events/(' + calendarId.source.slice(1, -1) + ')/delete$');
export const calendarSubscribePath = '/api/calendar/connections/subscribe';
export const calendarPairPath = '/api/calendar/connections/pair';
export const calendarDisconnectPath = '/api/calendar/connections/remove';
export const calendarConnectionWrites = new Set([calendarSubscribePath, calendarPairPath, calendarDisconnectPath]);
