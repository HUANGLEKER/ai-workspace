import ELK, { type ElkLayoutArguments, type ElkNode } from 'elkjs/lib/elk-api.js'
import workerUrl from 'elkjs/lib/elk-worker.min.js?url'

// Mermaid only uses layout(). Keep the classic worker out of the main thread
// and release its graph and engine after each layout, including failed loads.
export default class MermaidElk {
  async layout(graph: ElkNode, options?: ElkLayoutArguments) {
    const worker = new Worker(workerUrl)
    try {
      const failed = new Promise<never>((_, reject) => {
        worker.onerror = () => reject(new Error('图表布局引擎加载失败'))
        worker.onmessageerror = () => reject(new Error('图表布局结果解析失败'))
      })
      const elk = new ELK({ workerFactory: () => worker })
      // Mermaid attaches drawing callbacks and SVG references to ELK's JSON
      // graph. Keep those on the original objects for main-thread painting.
      const layoutGraph: ElkNode = JSON.parse(
        JSON.stringify(graph, (_, value) => (value instanceof Node ? undefined : value)),
      )
      return await Promise.race([elk.layout(layoutGraph, options), failed])
    } finally {
      worker.terminate()
    }
  }
}
