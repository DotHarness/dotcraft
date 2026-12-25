import type { DynamicToolCallParams, ThreadConfiguration, ThreadStartParams } from '@dotcraft/sdk/contracts'
import { answerWrapUp, WRAP_UP_FUNCTION, WRAP_UP_TOOL, type WrapUpResult } from '@dotcraft/sdk/wrap-up'

export function withPhoneTools(config: ThreadConfiguration | undefined): Pick<ThreadStartParams, 'config' | 'dynamicTools'> {
  return {
    config: { ...config, codeModeExcludedNamespaces: [WRAP_UP_TOOL.namespace] },
    dynamicTools: [
      { type: 'namespace', name: WRAP_UP_TOOL.namespace, description: 'The next-step box the user answers.', tools: [WRAP_UP_FUNCTION] },
    ],
  }
}

/** Throws for any other tool: that declines the call, where a failed result would end it for Desktop too. */
export function answerToolCall({ namespace, tool, arguments: args }: DynamicToolCallParams): WrapUpResult {
  if (namespace !== WRAP_UP_TOOL.namespace || tool !== WRAP_UP_TOOL.name) throw new Error(`The phone does not handle ${tool}.`)
  return answerWrapUp(args).result
}
