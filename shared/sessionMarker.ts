// P2 fix 24: what a browser using cookie sessions holds in place of its token.
// The real token lives only in the HttpOnly `cgp_session` cookie, out of reach
// of page scripts. Not a secret: it only means "use my cookie".
export const COOKIE_SESSION_MARKER = "cookie-session";
export const SESSION_COOKIE_NAME = "cgp_session";
