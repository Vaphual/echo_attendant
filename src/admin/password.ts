export function passwordIssue(password: string): string | null {
  if ([...password].length < 12 || !password.trim()) return 'Use a password with at least 12 characters.'
  if (new TextEncoder().encode(password).length > 72) return 'Use a password of at most 72 UTF-8 bytes.'
  return null
}
