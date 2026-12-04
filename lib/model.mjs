export class ModelError extends Error {
  constructor(message, code = 'MODEL_ERROR') {
    super(message)
    this.name = 'ModelError'
    this.code = code
  }
}

export function chooseRoute(ctx, config = {}) {
  if (config.provider && config.model) {
    return {
      provider: config.provider,
      model: config.model,
      ...(config.reasoningEffort ? { reasoningEffort: config.reasoningEffort } : {}),
    }
  }
  const current = ctx.get('agentDefaultModel')?.currentSelection?.()
  if (current?.provider && current?.model) return current
  throw new ModelError('未找到 DSH 默认模型，请在口袋鱼塘设置中填写 provider 和 model', 'NO_MODEL_ROUTE')
}

export async function listModelRoutes(ctx) {
  const routes = []
  for (const provider of ctx.llm.listProviders()) {
    try {
      const models = await ctx.llm.listModels(provider.id)
      for (const model of models) routes.push({ provider: provider.id, model: model.id, name: model.name })
    } catch {
      routes.push({ provider: provider.id, model: '', name: provider.displayName || provider.id })
    }
  }
  return routes
}

export async function generateText(ctx, config, prompt, options = {}) {
  const route = chooseRoute(ctx, config)
  if (options.lightweight && !config.reasoningEffort && typeof ctx.llm.resolveModelInfo === 'function') {
    try {
      const info = await ctx.llm.resolveModelInfo(route.provider, route.model, options.signal)
      const first = info.reasoning?.efforts?.[0]?.id
      if (first) route.reasoningEffort = first
    } catch {}
  }
  const deltas = new Map()
  const closed = new Map()
  const order = []
  let usage
  let terminal
  const request = {
    ...route,
    maxTokens: options.maxTokens || 700,
    temperature: options.temperature ?? 0.7,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    ...(options.signal ? { signal: options.signal } : {}),
  }
  for await (const chunk of ctx.llm.stream(request)) {
    if (chunk.type === 'text-delta') {
      if (!deltas.has(chunk.index)) { deltas.set(chunk.index, ''); order.push(chunk.index) }
      deltas.set(chunk.index, deltas.get(chunk.index) + chunk.text)
    } else if (chunk.type === 'block-end' && chunk.block?.type === 'text') {
      if (!closed.has(chunk.index) && !deltas.has(chunk.index)) order.push(chunk.index)
      closed.set(chunk.index, chunk.block.text || '')
    } else if (chunk.type === 'usage') usage = chunk.usage
    else if (chunk.type === 'finish') terminal = chunk.reason
  }
  if (!terminal) throw new ModelError('模型流没有结束回执', 'NO_FINISH')
  if (terminal.kind === 'error' || terminal.kind === 'aborted') {
    const failure = terminal.failure || {}
    throw new ModelError(failure.message || `模型调用结束：${terminal.kind}`, failure.code || terminal.kind)
  }
  const text = order.map(index => closed.has(index) ? closed.get(index) : deltas.get(index)).join('').trim()
  if (!text) throw new ModelError('模型没有返回可发送的正文', 'EMPTY_MODEL_TEXT')
  return { text, route, usage }
}

export function cleanCommentText(text, maxLength = 900) {
  return String(text || '')
    .replace(/^```(?:markdown|text)?\s*/i, '')
    .replace(/\s*```$/,'')
    .replace(/^回复[:：]\s*/,'')
    .trim()
    .slice(0, maxLength)
    .trim()
}
