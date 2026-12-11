// Minimal stand-in for @actions/core, which @actions/glob uses only for logging.
// The real package pulls an HTTP client stack into the bundle that this step never uses.
export function debug(_message: string): void {}

export function info(message: string): void {
  console.log(message);
}
