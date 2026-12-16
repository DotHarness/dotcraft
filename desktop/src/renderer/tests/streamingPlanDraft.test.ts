import { beforeEach, describe, expect, it } from 'vitest'
import {
  buildStreamingPlanDraft,
  selectStreamingPlanDraft,
  selectTurnTodoDraft,
  useConversationStore
} from '../stores/conversationStore'
import { coreToolFields, streamingToolCallStarted } from './testToolPresentation'

describe('selectStreamingPlanDraft', () => {
  beforeEach(() => {
    useConversationStore.getState().reset()
  })

  it('returns a partial plan draft from single-field Markdown while CreatePlan arguments stream', () => {
    const store = useConversationStore.getState()

    store.setTurns([
      {
        id: 'turn-1',
        threadId: 'thread-1',
        status: 'running',
        items: [],
        startedAt: new Date().toISOString()
      }
    ])
    store.onItemStarted(streamingToolCallStarted('turn-1', 'item-plan-1', 'CreatePlan', 'call-1'))
    store.onToolCallArgumentsDelta({
      turnId: 'turn-1',
      itemId: 'item-plan-1',
      delta: '{"plan":"# Ship feature X\\n\\n## 概览\\n\\nStep',
      toolName: 'CreatePlan',
      callId: 'call-1'
    })
    store.onToolCallArgumentsDelta({
      turnId: 'turn-1',
      itemId: 'item-plan-1',
      delta: ' one\\n\\n## Changes\\n\\n- Do it',
      toolName: 'CreatePlan',
      callId: 'call-1'
    })

    const draft = selectStreamingPlanDraft(useConversationStore.getState())
    expect(draft).not.toBeNull()
    expect(draft?.itemId).toBe('item-plan-1')
    expect(draft?.title).toBe('Ship feature X')
    expect(draft?.overview).toBe('Step one')
    expect(draft?.plan).toContain('# Ship feature X')
    expect(draft?.content).toContain('## 概览')
  })

  it('extracts closed todo objects from the streaming todos array', () => {
    const store = useConversationStore.getState()
    store.setTurns([
      {
        id: 'turn-1',
        threadId: 'thread-1',
        status: 'running',
        items: [],
        startedAt: new Date().toISOString()
      }
    ])

    const slash = String.fromCharCode(92)
    store.onItemStarted(streamingToolCallStarted('turn-1', 'item-plan-2', 'CreatePlan', 'call-2'))
    store.onToolCallArgumentsDelta({
      turnId: 'turn-1',
      itemId: 'item-plan-2',
      delta: `{"plan":"# X","todos":[{"id":"t1","content":"${slash}u4fee${slash}u590d${slash}u6d41${slash}u5f0f${slash}u8ba1${slash}u5212","status":"pending"},{"id":"t2","content":"do B",`,
      toolName: 'CreatePlan',
      callId: 'call-2'
    })

    const draft = selectStreamingPlanDraft(useConversationStore.getState())
    expect(draft?.todos).toHaveLength(1)
    expect(draft?.todos[0]).toEqual({ id: 't1', content: '修复流式计划', status: 'pending' })
  })

  it('stops returning a draft once the tool call completes', () => {
    const store = useConversationStore.getState()
    store.setTurns([
      {
        id: 'turn-1',
        threadId: 'thread-1',
        status: 'running',
        items: [],
        startedAt: new Date().toISOString()
      }
    ])

    expect(selectStreamingPlanDraft(useConversationStore.getState())).toBeNull()
    store.onItemStarted(streamingToolCallStarted('turn-1', 'item-plan-3', 'CreatePlan', 'call-3'))
    store.onToolCallArgumentsDelta({
      turnId: 'turn-1',
      itemId: 'item-plan-3',
      delta: '{"plan":"# Y"',
      toolName: 'CreatePlan',
      callId: 'call-3'
    })

    expect(selectStreamingPlanDraft(useConversationStore.getState())).not.toBeNull()

    store.onItemCompleted({
      turnId: 'turn-1',
      item: {
        id: 'item-plan-3',
        type: 'toolCall',
        status: 'completed',
        toolCallId: 'call-3',
        turnId: 'turn-1',
        payload: {
          toolName: 'CreatePlan', ...coreToolFields('CreatePlan'),
          arguments: { plan: '# Y' }
        }
      }
    })

    expect(selectStreamingPlanDraft(useConversationStore.getState())).toBeNull()
  })

  it('falls back to legacy title and overview fields when plan is absent', () => {
    const draft = buildStreamingPlanDraft(
      'item-legacy',
      '{"title":"Legacy Plan","overview":"Legacy overview"'
    )

    expect(draft.title).toBe('Legacy Plan')
    expect(draft.overview).toBe('Legacy overview')
    expect(draft.plan).toBeNull()
    expect(draft.content).toBeNull()
  })
})

describe('selectTurnTodoDraft', () => {
  beforeEach(() => {
    useConversationStore.getState().reset()
  })

  const store = () => useConversationStore.getState()
  const draft = (snapshot: Parameters<typeof selectTurnTodoDraft>[1] = null) => selectTurnTodoDraft(store().turns[0], snapshot)

  function streamTodoWrite(...deltas: string[]) {
    store().setTurns([{ id: 'turn-1', threadId: 'thread-1', status: 'running', items: [], startedAt: new Date().toISOString() }])
    store().onItemStarted(streamingToolCallStarted('turn-1', 'item-todo', 'TodoWrite', 'call-todo'))
    for (const delta of deltas) {
      store().onToolCallArgumentsDelta({ turnId: 'turn-1', itemId: 'item-todo', delta, toolName: 'TodoWrite', callId: 'call-todo' })
    }
  }

  it('adds each step once its object closes', () => {
    streamTodoWrite('{"intro":"Fix the menu.","todos":[{"content":"Read the menu","status":"in_progress"},{"content":"Chan')
    expect(draft()).toEqual({
      saved: false,
      intro: 'Fix the menu.',
      todos: [{ id: 'todo-1', content: 'Read the menu', status: 'in_progress' }]
    })

    store().onToolCallArgumentsDelta({ turnId: 'turn-1', itemId: 'item-todo', delta: 'ge it","status":"pending"}', toolName: 'TodoWrite', callId: 'call-todo' })
    expect(draft()?.todos.map((todo) => [todo.content, todo.status])).toEqual([
      ['Read the menu', 'in_progress'],
      ['Change it', 'pending']
    ])
  })

  it('has nothing to show before the first step closes or for a progress update', () => {
    streamTodoWrite('{"intro":"Fix the menu.","todos":[{"content":"Read')
    expect(draft()).toBeNull()

    streamTodoWrite('{"advance":true}')
    expect(draft()).toBeNull()
  })

  const list = '{"intro":"Fix the menu.","todos":[{"content":"Read the menu","status":"in_progress"}]}'
  const savedList = { intro: 'Fix the menu.', todos: [{ id: 'todo-1', content: 'Read the menu', status: 'in_progress' as const }] }

  function completeTodoWrite() {
    store().onItemCompleted({
      turnId: 'turn-1',
      item: {
        id: 'item-todo',
        type: 'toolCall',
        status: 'completed',
        toolCallId: 'call-todo',
        turnId: 'turn-1',
        payload: { toolName: 'TodoWrite', ...coreToolFields('TodoWrite'), arguments: JSON.parse(list) }
      }
    })
  }

  function finishTodoWrite(success: boolean) {
    store().onItemCompleted({
      turnId: 'turn-1',
      item: { id: 'item-todo-result', type: 'toolResult', payload: { callId: 'call-todo', success, result: 'Task list replaced.' } }
    })
  }

  it('keeps a completed call\'s list until its result and snapshot arrive', () => {
    streamTodoWrite(list)
    completeTodoWrite()
    expect(draft()).toMatchObject({ saved: true, todos: [{ content: 'Read the menu', status: 'in_progress' }] })

    finishTodoWrite(true)
    expect(draft()).toMatchObject({ saved: true })
    expect(draft(savedList)).toBeNull()
  })

  it('does not hand off to an earlier list with the same steps', () => {
    streamTodoWrite(list)
    completeTodoWrite()
    finishTodoWrite(true)

    expect(draft({ ...savedList, todos: [{ ...savedList.todos[0], status: 'completed' }] })).toMatchObject({ saved: true })
    expect(draft({ ...savedList, intro: 'Earlier work.' })).toMatchObject({ saved: true })
  })

  it('drops the list of a rejected call', () => {
    streamTodoWrite(list)
    completeTodoWrite()
    finishTodoWrite(false)
    expect(draft()).toBeNull()
  })
})
