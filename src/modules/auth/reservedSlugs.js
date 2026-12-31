// Workspace IDs public signup may not claim: they can become subdomains, so they
// must not pass for the platform itself or for its infrastructure.
export const RESERVED_SLUGS = new Set([
  'admin', 'administrator', 'api', 'app', 'assets', 'auth', 'billing', 'blog', 'cdn',
  'compliance', 'dashboard', 'default', 'demo', 'dev', 'docs', 'ftp', 'help', 'login', 'mail',
  'onboard', 'payments', 'platform', 'remitx', 'root', 'secure', 'security', 'smtp',
  'staging', 'static', 'status', 'support', 'system', 'test', 'webhook', 'webhooks', 'www',
]);
