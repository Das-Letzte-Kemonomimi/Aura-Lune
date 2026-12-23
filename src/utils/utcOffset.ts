/** The WebView's UTC offset in minutes east of UTC (the Rust side stores and expects this sign). */
export function currentUtcOffsetMin(): number {
  return -new Date().getTimezoneOffset();
}
