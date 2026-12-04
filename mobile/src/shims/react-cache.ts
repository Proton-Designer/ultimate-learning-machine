// What a WEB file gets when it asks for "react" (shared/rules.js): only the server's cache(), which on the phone just calls through.
export const cache = <T>(read: T): T => read;
