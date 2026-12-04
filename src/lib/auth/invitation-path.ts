export function invitationToken(path: string): string | undefined {
  return /^\/invite\/([a-f0-9]{48})$/.exec(path)?.[1];
}
