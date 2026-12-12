// Studio is off unless explicitly enabled, so existing pages and navigation are untouched by default.
// Enable with VITE_STUDIO_ENABLED=true in the Vercel project settings.
export const studioEnabled = (import.meta.env?.VITE_STUDIO_ENABLED as string | undefined) === 'true'
