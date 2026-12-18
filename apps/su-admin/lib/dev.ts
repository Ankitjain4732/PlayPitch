/**
 * Dev mode lets a laptop use http://localhost site URLs and the sample data's unencrypted secrets.
 * Off unless SU_DEV_MODE=true; never set it on a real server.
 */
export const devMode = () => process.env.SU_DEV_MODE === 'true';
