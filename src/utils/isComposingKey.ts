/**
 * Whether a key press belongs to an input method that is composing text (Japanese, Chinese). WebKit
 * sends the key that ends a composition after it, with `isComposing` false: only key code 229 tells.
 */
export function isComposingKey(event: KeyboardEvent): boolean {
  // oxlint-disable-next-line typescript/no-deprecated -- WebKit marks that key with nothing else.
  return event.isComposing || event.keyCode === 229;
}
