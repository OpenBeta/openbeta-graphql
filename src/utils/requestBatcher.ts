interface PendingLoad<K, V> {
  keys: K[]
  resolve: (values: Map<K, V>) => void
  reject: (reason?: unknown) => void
}

/**
 * Minimal request-scoped batcher (DataLoader-like) for combining lookups
 * made in the same tick into a single batch call.
 */
export class RequestBatcher<K, V> {
  private readonly pending: Array<PendingLoad<K, V>> = []
  private dispatchScheduled = false

  constructor (private readonly batchLoad: (keys: K[]) => Promise<Map<K, V>>) {}

  async loadMany (keys: K[]): Promise<Map<K, V>> {
    if (keys.length === 0) return new Map()
    return await new Promise<Map<K, V>>((resolve, reject) => {
      this.pending.push({ keys, resolve, reject })
      if (!this.dispatchScheduled) {
        this.dispatchScheduled = true
        queueMicrotask(() => {
          void this.dispatch()
        })
      }
    })
  }

  private async dispatch (): Promise<void> {
    this.dispatchScheduled = false
    const batch = this.pending.splice(0)
    if (batch.length === 0) return

    const uniqueKeys = new Set<K>()
    for (const item of batch) {
      for (const key of item.keys) uniqueKeys.add(key)
    }

    try {
      const values = await this.batchLoad([...uniqueKeys])
      for (const item of batch) item.resolve(values)
    } catch (error) {
      for (const item of batch) item.reject(error)
    }
  }
}
