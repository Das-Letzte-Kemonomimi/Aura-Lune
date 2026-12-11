/** The names in a tag that can hold several values, which the library stores joined with `; `. */
export function splitTagValues(value: string | null | undefined): string[] {
  return (value ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean);
}
