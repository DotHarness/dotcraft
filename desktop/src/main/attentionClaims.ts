export class AttentionClaims {
  private readonly seen = new Set<string>()

  claim(threadId: string, turnId: string, requestId: string): boolean {
    const key = [threadId, turnId, requestId].join('\n')
    if (this.seen.has(key)) return false
    this.seen.add(key)
    return true
  }
}
