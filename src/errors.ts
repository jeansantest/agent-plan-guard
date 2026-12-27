/** Bad usage or configuration. The message is safe to print: it never quotes file contents. */
export class ConfigError extends Error {
  override name = 'ConfigError';
}
