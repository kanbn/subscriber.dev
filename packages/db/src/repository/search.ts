export function literalSubstring(value: string) {
  return "%" + value.replace(/[\\%_]/g, "\\$&") + "%";
}
