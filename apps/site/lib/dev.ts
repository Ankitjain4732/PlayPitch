/** Laptop only: plain-http cookies, http://localhost SU URLs, the sample data's unencrypted secrets. Never on a server. */
export const devMode = () => process.env.SITE_DEV_MODE === 'true';
