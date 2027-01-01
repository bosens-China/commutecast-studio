import { useCallback, useEffect, useRef, useState } from 'react';
import type { PublicConfig } from '../types';
import { sharedWsClient } from '../utils/wsClient';
import type { TextLlmTestState } from '../components/keys/TextLlmProviderFields';

interface PublicChatGptAccount {
  clientId: string;
  email?: string;
  name?: string;
  label: string;
  connected: boolean;
  signedInOnly: boolean;
  hasPlanUsage: boolean;
  active: boolean;
}

export interface ChatGptAuthStatus {
  connected: boolean;
  signedInOnly: boolean;
  activeClientId?: string;
  activeEmail?: string;
  activeLabel?: string;
  accounts: PublicChatGptAccount[];
  usageSettingsUrl: string;
  selectedModel?: string;
}

export interface ChatGptModelOption {
  slug: string;
  displayName: string;
}

const WELCOME_STORAGE_KEY = 'earflow.chatgptPlanWelcomeSeen';

function readWelcomeSeen(): boolean {
  try {
    return window.localStorage.getItem(WELCOME_STORAGE_KEY) === '1';
  } catch {
    return true;
  }
}

export function useChatGptPlanAuth(params: {
  config: PublicConfig | null;
  onConfigUpdated: (next: PublicConfig) => void;
  onTestResult: (result: TextLlmTestState | null) => void;
  onError: (msg: string | null) => void;
}) {
  const { config, onConfigUpdated, onTestResult, onError } = params;
  const onConfigUpdatedRef = useRef(onConfigUpdated);
  const onTestResultRef = useRef(onTestResult);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onConfigUpdatedRef.current = onConfigUpdated;
    onTestResultRef.current = onTestResult;
    onErrorRef.current = onError;
  }, [onConfigUpdated, onTestResult, onError]);
  const [status, setStatus] = useState<ChatGptAuthStatus | null>(null);
  const [models, setModels] = useState<ChatGptModelOption[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [pendingAuthUrl, setPendingAuthUrl] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [limitHit, setLimitHit] = useState(false);
  const [customMode, setCustomMode] = useState(false);
  const [modelDraft, setModelDraft] = useState(config?.chatgptPlanModel || '');
  const [syncedModel, setSyncedModel] = useState(config?.chatgptPlanModel || '');
  const [showWelcome, setShowWelcome] = useState(false);
  const pollRef = useRef<number | null>(null);
  const startingRef = useRef(false);

  const serverModel = config?.chatgptPlanModel || '';
  if (serverModel !== syncedModel) {
    setSyncedModel(serverModel);
    setModelDraft(serverModel);
  }

  const stopPolling = useCallback(() => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const loadModels = useCallback(async () => {
    setLoadingModels(true);
    try {
      const res = await fetch('/api/chatgpt/models');
      const data = (await res.json().catch(() => ({}))) as {
        models?: ChatGptModelOption[];
        selectedModel?: string;
        config?: PublicConfig;
        error?: string;
      };
      if (!res.ok) {
        onErrorRef.current(data.error || '拉取 ChatGPT 可用模型失败');
        return;
      }
      const list = data.models ?? [];
      setModels(list);
      if (data.config) onConfigUpdatedRef.current(data.config);
      if (data.selectedModel) setModelDraft(data.selectedModel);
      setCustomMode(
        Boolean(data.selectedModel) &&
          list.length > 0 &&
          !list.some((m) => m.slug === data.selectedModel)
      );
    } catch {
      onErrorRef.current('拉取 ChatGPT 可用模型时发生网络错误');
    } finally {
      setLoadingModels(false);
    }
  }, []);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/chatgpt/status');
      if (!res.ok) return;
      const data = (await res.json()) as ChatGptAuthStatus;
      setStatus(data);
      if (data.connected) void loadModels();
    } catch {
      // ignore
    }
  }, [loadModels]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadStatus();
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [loadStatus]);

  useEffect(() => () => stopPolling(), [stopPolling]);

  const finishAuthSuccess = useCallback(
    async (hasPlanUsage?: boolean) => {
      stopPolling();
      setAuthorizing(false);
      setAuthNotice(null);
      setPendingAuthUrl(null);
      const cfgRes = await fetch('/api/config').catch(() => null);
      if (cfgRes?.ok) onConfigUpdatedRef.current((await cfgRes.json()) as PublicConfig);
      await loadStatus();
      if (hasPlanUsage && !readWelcomeSeen()) setShowWelcome(true);
    },
    [loadStatus, stopPolling]
  );

  useEffect(() => {
    return sharedWsClient.subscribe((msg) => {
      if (msg.type !== 'chatgpt:auth') return;
      const payload = msg.payload as unknown as ChatGptAuthStatus & {
        attempt?: { status?: string; message?: string; hasPlanUsage?: boolean };
      };
      setStatus(payload);
      const attempt = payload.attempt;
      if (attempt?.status === 'completed') {
        void finishAuthSuccess(attempt.hasPlanUsage);
      } else if (attempt?.status === 'declined' || attempt?.status === 'error') {
        stopPolling();
        setAuthorizing(false);
        setAuthNotice(null);
        setPendingAuthUrl(null);
        onErrorRef.current(attempt.message || 'ChatGPT 授权未完成');
      }
    });
  }, [finishAuthSuccess, stopPolling]);

  const startOAuth = (options?: { clientId?: string; forceConsent?: boolean }) => {
    if (startingRef.current) return;
    startingRef.current = true;
    stopPolling();
    setAuthorizing(true);
    setLimitHit(false);
    onError(null);
    onTestResult(null);

    const attemptId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const q = new URLSearchParams({ attemptId });
    if (options?.clientId) q.set('clientId', options.clientId);
    if (options?.forceConsent) q.set('forceConsent', '1');
    const launchUrl = `/api/chatgpt/auth/launch?${q.toString()}`;

    setPendingAuthUrl(launchUrl);
    setAuthNotice('已打开 ChatGPT 官方登录页，请在浏览器中完成登录与确认...');

    // Synchronous real-URL open inside user click gesture — works in Safari, Chrome, and Webviews
    window.open(launchUrl, '_blank', 'noopener,noreferrer');

    pollRef.current = window.setInterval(async () => {
      try {
        const pollRes = await fetch(`/api/chatgpt/auth/attempt/${attemptId}`);
        if (!pollRes.ok) return;
        const pollData = (await pollRes.json()) as {
          attempt: { status: string; message?: string; hasPlanUsage?: boolean };
          status: ChatGptAuthStatus;
          config?: PublicConfig;
        };
        if (pollData.attempt.status === 'pending') return;
        setStatus(pollData.status);
        if (pollData.config) onConfigUpdatedRef.current(pollData.config);
        if (pollData.attempt.status === 'completed') {
          void finishAuthSuccess(pollData.attempt.hasPlanUsage);
        } else {
          stopPolling();
          setAuthorizing(false);
          setAuthNotice(null);
          setPendingAuthUrl(null);
          onErrorRef.current(pollData.attempt.message || 'ChatGPT 授权未完成');
        }
      } catch {
        // keep polling
      }
    }, 1200);
    window.setTimeout(() => {
      startingRef.current = false;
    }, 300);
  };

  const selectAccount = async (clientId: string) => {
    onError(null);
    onTestResult(null);
    const res = await fetch('/api/chatgpt/account/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      status?: ChatGptAuthStatus;
      config?: PublicConfig;
      error?: string;
    };
    if (!res.ok) {
      onError(data.error || '切换账号失败');
      return;
    }
    if (data.status) setStatus(data.status);
    if (data.config) onConfigUpdated(data.config);
    if (data.status?.connected) void loadModels();
  };

  const signOut = async () => {
    onError(null);
    onTestResult(null);
    setLimitHit(false);
    const res = await fetch('/api/chatgpt/auth/signout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: status?.activeClientId }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      status?: ChatGptAuthStatus;
      remoteRevoked?: boolean;
      config?: PublicConfig;
    };
    if (data.status) setStatus(data.status);
    if (data.config) onConfigUpdated(data.config);
    setModels([]);
    if (data.remoteRevoked === false) {
      onError('本地令牌已清除，但远端撤销未确认；如需彻底断开请在 ChatGPT 设置中断开应用。');
    }
  };

  const testConnection = async () => {
    setTesting(true);
    setLimitHit(false);
    onError(null);
    onTestResult(null);
    try {
      const res = await fetch('/api/keys/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier: 'chatgpt-plan', model: modelDraft.trim() || undefined }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<TextLlmTestState> & {
        models?: ChatGptModelOption[];
        usageLimitExceeded?: boolean;
        error?: string;
      };
      if (Array.isArray(data.models) && data.models.length > 0) setModels(data.models);
      if (data.usageLimitExceeded) setLimitHit(true);
      onTestResult({
        ok: res.ok && Boolean(data.ok),
        message: data.message || data.error || `HTTP ${res.status}`,
        latencyMs: data.latencyMs,
      });
    } catch (err) {
      onTestResult({ ok: false, message: err instanceof Error ? err.message : '测试连接失败' });
    } finally {
      setTesting(false);
    }
  };

  const cancelAuth = () => {
    stopPolling();
    setAuthorizing(false);
    setAuthNotice(null);
    setPendingAuthUrl(null);
  };

  const dismissWelcome = () => {
    try {
      window.localStorage.setItem(WELCOME_STORAGE_KEY, '1');
    } catch {
      // ignore
    }
    setShowWelcome(false);
  };

  return {
    status,
    models,
    loadingModels,
    authorizing,
    authNotice,
    pendingAuthUrl,
    testing,
    limitHit,
    customMode,
    setCustomMode,
    modelDraft,
    setModelDraft,
    showWelcome,
    dismissWelcome,
    loadModels,
    startOAuth,
    cancelAuth,
    selectAccount,
    signOut,
    testConnection,
  };
}
