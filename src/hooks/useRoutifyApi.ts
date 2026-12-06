/**
 * API-backed harness for the Routify UI.
 *
 * The backend is the single source of truth: every successful write returns a
 * full `SnapshotResponse`, and 409 responses may carry a snapshot too. This
 * hook keeps the latest snapshot and exposes the same action surface the
 * existing card components expect.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BlockedResolutionAction,
  CardActionPayload,
  ChatMessage,
  ConflictOption,
  ConstraintsLedger,
  ItineraryState,
  MemoryAtom,
  OptionItem,
  PendingDryRunPreview,
  StreamingStage,
  SwapCandidateOption,
  TripDraftSummary,
  UndoEntry,
} from '../types/routify';
import type { SnapshotResponse } from '../../server/types/api';
import { newActionId, RoutifyApiError, routifyApi } from '../api/client';

export interface UiApiError {
  message: string;
  code?: string;
  requestId?: string;
}

const EMPTY_STATE: ItineraryState = {
  session_id: '',
  version: 1,
  fencing_token: 1,
  status: 'COLLECTING',
  memory_snapshot_id: 'snap-0',
  scope_hash: '',
  constraints_ledger: {
    dietary_restrictions: [],
    custom_hard_rules: [],
  },
  days: [],
  resolved_conflicts: [],
};

const STREAMING_STAGES: StreamingStage[] = [
  { id: 'stage-parse', label: '解析出行需求与偏好记忆', status: 'active' },
  { id: 'stage-plan', label: '生成交通住宿与逐日行程方案', status: 'pending' },
  { id: 'stage-verify', label: '校验 20 项行程与预算规则', status: 'pending' },
];

function friendlyMessage(error: RoutifyApiError): string {
  switch (error.code) {
    case 'VERSION_CONFLICT':
      return '行程状态已更新，已为你刷新到最新版本，请重试刚才的操作。';
    case 'CARD_STALE':
      return '卡片信息已更新，请重新确认后再操作。';
    case 'CARD_NOT_ACTIVE':
      return '该卡片已失效或已提交，请使用最新卡片。';
    case 'DRAFT_NOT_ACTIVE':
      return '当前激活草稿已切换，已为你刷新最新状态。';
    case 'BLOCKED_UNRESOLVED':
      return '这个解套方案仍无法通过校验，请改选其它方案。';
    case 'NO_UNDO':
      return '当前没有可撤销的步骤。';
    case 'ACTION_ID_CONFLICT':
      return '操作请求发生冲突，已刷新状态，请重试。';
    case 'VALIDATION_ERROR':
      return error.message || '提交内容不合法，请检查后重试。';
    case 'PAYLOAD_TOO_LARGE':
      return '请求内容过大，请精简输入后重试。';
    case 'BAD_JSON':
      return '请求格式错误，请重试。';
    case 'DB_BUSY':
      return '服务繁忙，请稍后重试。';
    case 'DRAFT_NOT_FOUND':
      return '草稿已不存在，正在重新加载。';
    case 'NETWORK_ERROR':
      return '无法连接后端 API，请确认服务已启动。';
    default:
      return error.message || '操作失败，请重试。';
  }
}

function toUiError(error: unknown): UiApiError {
  if (error instanceof RoutifyApiError) {
    return {
      message: friendlyMessage(error),
      code: error.code,
      requestId: error.requestId,
    };
  }
  return {
    message: error instanceof Error ? error.message : '操作失败，请重试。',
  };
}

export function useRoutifyApi() {
  const [snapshot, setSnapshot] = useState<SnapshotResponse | null>(null);
  const [isBootstrapping, setIsBootstrapping] = useState(true);
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<UiApiError | null>(null);
  const [pendingSendText, setPendingSendText] = useState<string | null>(null);

  const snapshotRef = useRef<SnapshotResponse | null>(null);
  const mountedRef = useRef(true);
  const busyRef = useRef(false);
  const seqRef = useRef(0);
  const bootstrappedRef = useRef(false);

  const applySnapshot = useCallback((next: SnapshotResponse) => {
    snapshotRef.current = next;
    setSnapshot(next);
  }, []);

  const bootstrap = useCallback(async () => {
    if (mountedRef.current) {
      setIsBootstrapping(true);
      setError(null);
    }
    const seq = ++seqRef.current;
    try {
      const next = await routifyApi.bootstrap();
      if (!mountedRef.current || seq !== seqRef.current) return;
      applySnapshot(next);
    } catch (caught) {
      if (!mountedRef.current || seq !== seqRef.current) return;
      setError(toUiError(caught));
    } finally {
      if (mountedRef.current && seq === seqRef.current) {
        setIsBootstrapping(false);
      }
    }
  }, [applySnapshot]);

  useEffect(() => {
    mountedRef.current = true;
    if (!bootstrappedRef.current) {
      bootstrappedRef.current = true;
      void bootstrap();
    }
    return () => {
      mountedRef.current = false;
    };
  }, [bootstrap]);

  const runSnapshotOp = useCallback(
    async (
      operation: (current: SnapshotResponse) => Promise<SnapshotResponse>,
      options: { optimisticText?: string } = {}
    ): Promise<void> => {
      const current = snapshotRef.current;
      if (!current) {
        setError({ message: '尚未连接到后端，请稍候重试。' });
        return;
      }
      if (busyRef.current) {
        setError({ message: '上一个操作还在处理中，请稍候。' });
        return;
      }

      busyRef.current = true;
      setIsStreaming(true);
      setError(null);
      if (options.optimisticText) {
        setPendingSendText(options.optimisticText);
      }
      const seq = ++seqRef.current;

      try {
        const next = await operation(current);
        if (!mountedRef.current || seq !== seqRef.current) return;
        applySnapshot(next);
      } catch (caught) {
        if (!mountedRef.current || seq !== seqRef.current) return;
        if (caught instanceof RoutifyApiError && caught.snapshot) {
          applySnapshot(caught.snapshot);
        }
        if (caught instanceof RoutifyApiError && caught.code === 'DRAFT_NOT_FOUND') {
          queueMicrotask(() => {
            if (mountedRef.current && !busyRef.current) void bootstrap();
          });
        }
        setError(toUiError(caught));
      } finally {
        if (mountedRef.current && seq === seqRef.current) {
          setIsStreaming(false);
          setPendingSendText(null);
        }
        busyRef.current = false;
      }
    },
    [applySnapshot, bootstrap]
  );

  const sendMessage = useCallback(
    (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;
      void runSnapshotOp(
        (current) =>
          routifyApi.sendMessage(current.active_draft_id, {
            action_id: newActionId('msg'),
            expected_version: current.draft.state.version,
            text,
          }),
        { optimisticText: text }
      );
    },
    [runSnapshotOp]
  );

  const submitTripParams = useCallback(
    (action: CardActionPayload, ledger: ConstraintsLedger) =>
      runSnapshotOp((current) =>
        routifyApi.submitTripParam(current.active_draft_id, {
          action_id: action.action_id,
          expected_version: current.draft.state.version,
          card_id: action.card_id,
          card_version: action.card_version,
          ledger,
        })
      ),
    [runSnapshotOp]
  );

  const reopenParamCard = useCallback(
    (cardId: string) =>
      runSnapshotOp((current) =>
        routifyApi.reopenTripParam(current.active_draft_id, cardId, {
          action_id: newActionId('reopen'),
        })
      ),
    [runSnapshotOp]
  );

  const resolveConflict = useCallback(
    (action: CardActionPayload, option: ConflictOption) =>
      runSnapshotOp((current) =>
        routifyApi.resolveConflict(current.active_draft_id, {
          action_id: action.action_id,
          expected_version: current.draft.state.version,
          card_id: action.card_id,
          card_version: action.card_version,
          option_id: option.id,
        })
      ),
    [runSnapshotOp]
  );

  const selectPackageOption = useCallback(
    (action: CardActionPayload, option: OptionItem) =>
      runSnapshotOp((current) =>
        routifyApi.selectOption(current.active_draft_id, {
          action_id: action.action_id,
          expected_version: current.draft.state.version,
          card_id: action.card_id,
          card_version: action.card_version,
          option_id: option.id,
        })
      ),
    [runSnapshotOp]
  );

  const resolveBlocked = useCallback(
    (action: CardActionPayload, resolution: BlockedResolutionAction) =>
      runSnapshotOp((current) =>
        routifyApi.resolveBlocked(current.active_draft_id, {
          action_id: action.action_id,
          expected_version: current.draft.state.version,
          card_id: action.card_id,
          card_version: action.card_version,
          resolution_id: resolution.id,
        })
      ),
    [runSnapshotOp]
  );

  const toggleNodePin = useCallback(
    (cardId: string, dayIndex: number, nodeId: string) => {
      void runSnapshotOp((current) =>
        routifyApi.pinNode(current.active_draft_id, {
          action_id: newActionId('pin'),
          expected_version: current.draft.state.version,
          card_id: cardId,
          day_index: dayIndex,
          node_id: nodeId,
        })
      );
    },
    [runSnapshotOp]
  );

  const removeNode = useCallback(
    (cardId: string, dayIndex: number, nodeId: string) => {
      void runSnapshotOp((current) =>
        routifyApi.removeNode(current.active_draft_id, {
          action_id: newActionId('remove'),
          expected_version: current.draft.state.version,
          card_id: cardId,
          day_index: dayIndex,
          node_id: nodeId,
        })
      );
    },
    [runSnapshotOp]
  );

  const reorderNode = useCallback(
    (cardId: string, dayIndex: number, nodeId: string, direction: 'up' | 'down') => {
      void runSnapshotOp((current) =>
        routifyApi.reorderNode(current.active_draft_id, {
          action_id: newActionId('reorder'),
          expected_version: current.draft.state.version,
          card_id: cardId,
          day_index: dayIndex,
          node_id: nodeId,
          direction,
        })
      );
    },
    [runSnapshotOp]
  );

  const getSwapCandidates = useCallback(
    async (dayIndex: number, nodeId: string): Promise<SwapCandidateOption[]> => {
      const current = snapshotRef.current;
      if (!current) return [];
      const response = await routifyApi.getCandidates(
        current.active_draft_id,
        dayIndex,
        nodeId
      );
      return response.candidates;
    },
    []
  );

  const applySwapCandidate = useCallback(
    (cardId: string, dayIndex: number, nodeId: string, candidate: SwapCandidateOption) => {
      void runSnapshotOp((current) =>
        routifyApi.swapNode(current.active_draft_id, {
          action_id: newActionId('swap'),
          expected_version: current.draft.state.version,
          card_id: cardId,
          day_index: dayIndex,
          node_id: nodeId,
          candidate_id: candidate.candidate_id,
        })
      );
    },
    [runSnapshotOp]
  );

  const confirmDryRunPreview = useCallback(() => {
    const preview = snapshotRef.current?.pending_dry_run;
    if (!preview) return;
    void runSnapshotOp((current) =>
      routifyApi.confirmDryRun(current.active_draft_id, {
        action_id: newActionId('dryrun-confirm'),
        expected_version: current.draft.state.version,
        preview_id: preview.preview_id,
      })
    );
  }, [runSnapshotOp]);

  const cancelDryRunPreview = useCallback(() => {
    const preview = snapshotRef.current?.pending_dry_run;
    if (!preview) return;
    void runSnapshotOp((current) =>
      routifyApi.cancelDryRun(current.active_draft_id, {
        action_id: newActionId('dryrun-cancel'),
        expected_version: current.draft.state.version,
        preview_id: preview.preview_id,
      })
    );
  }, [runSnapshotOp]);

  const undoLastEdit = useCallback(() => {
    void runSnapshotOp((current) =>
      routifyApi.undo(current.active_draft_id, {
        action_id: newActionId('undo'),
        expected_version: current.draft.state.version,
      })
    );
  }, [runSnapshotOp]);

  const createNewDraft = useCallback(() => {
    void runSnapshotOp(() =>
      routifyApi.createDraft({ action_id: newActionId('draft') })
    );
  }, [runSnapshotOp]);

  const switchDraft = useCallback(
    (targetDraftId: string) => {
      if (targetDraftId === snapshotRef.current?.active_draft_id) return;
      void runSnapshotOp(() =>
        routifyApi.activateDraft(targetDraftId, {
          action_id: newActionId('activate'),
        })
      );
    },
    [runSnapshotOp]
  );

  const deleteDraft = useCallback(
    (targetDraftId: string) => {
      void runSnapshotOp(() =>
        routifyApi.deleteDraft(targetDraftId, {
          action_id: newActionId('delete'),
        })
      );
    },
    [runSnapshotOp]
  );

  const resetMemories = useCallback(() => {
    void runSnapshotOp(() =>
      routifyApi.resetMemories({ action_id: newActionId('memories-reset') })
    );
  }, [runSnapshotOp]);

  const messages = useMemo<ChatMessage[]>(() => {
    const base = snapshot?.draft.messages ?? [];
    if (!pendingSendText) return base;
    const now = Date.now();
    return [
      ...base,
      {
        id: `pending-user-${now}`,
        role: 'user',
        text: pendingSendText,
        created_at: now,
      },
      {
        id: `pending-assistant-${now}`,
        role: 'assistant',
        text: '',
        created_at: now,
        is_streaming: true,
        streaming_stages: STREAMING_STAGES,
      },
    ];
  }, [snapshot, pendingSendText]);

  const state = snapshot?.draft.state ?? EMPTY_STATE;
  const undoStack: UndoEntry[] = snapshot?.draft.undo_stack ?? [];
  const memories: MemoryAtom[] = snapshot?.memories ?? [];
  const draftSummaries: TripDraftSummary[] = snapshot?.drafts ?? [];
  const activeDraftId = snapshot?.active_draft_id ?? '';
  const pendingDryRun: PendingDryRunPreview | null = snapshot?.pending_dry_run ?? null;
  const latestUndoEntry: UndoEntry | null =
    undoStack.length > 0 ? undoStack[undoStack.length - 1] : null;

  const dismissError = useCallback(() => setError(null), []);
  const retryBootstrap = useCallback(() => {
    if (busyRef.current) return;
    void bootstrap();
  }, [bootstrap]);

  return {
    state,
    messages,
    memories,
    isStreaming,
    isLoading: isBootstrapping && snapshot === null,
    isBootstrapping,
    hasSnapshot: snapshot !== null,
    error,
    draftSummaries,
    activeDraftId,
    undoCount: undoStack.length,
    latestUndoEntry,
    pendingDryRun,
    sendMessage,
    submitTripParams,
    reopenParamCard,
    resolveConflict,
    selectPackageOption,
    toggleNodePin,
    getSwapCandidates,
    applySwapCandidate,
    confirmDryRunPreview,
    cancelDryRunPreview,
    removeNode,
    reorderNode,
    resolveBlocked,
    undoLastEdit,
    switchDraft,
    createNewDraft,
    deleteDraft,
    resetSession: createNewDraft,
    resetMemories,
    dismissError,
    retryBootstrap,
  };
}
