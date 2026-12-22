import React, { useState, useEffect, useRef } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  Sparkles,
  Send,
  TrendingDown,
  Truck,
  ShieldCheck,
  Calculator,
  FileCheck2,
  Loader2,
  HelpCircle,
  Workflow,
  Lock,
} from 'lucide-react';
import {
  useListConversationsQuery,
  useCreateConversationMutation,
  useListMessagesQuery,
  useSendMessageMutation,
} from '../../../features/ai/aiApi';
import { useListProjectsQuery } from '../../../features/project/projectApi';
import { useBillingStatus } from '../../../hooks/useBillingStatus';
import { UpgradeLock } from '../../../components/ui/UpgradeLock';
import { useToast } from '../../../components/ui/Toast';
import { toastErrorMessage } from '../../../lib/authErrors';
import { FormattedAIMessage } from '../../../components/ai/FormattedAIMessage';

const AGENTS = [
  { id: 'support', name: 'Support Chat', icon: HelpCircle, desc: 'Workspace navigation, setup & help' },
  { id: 'cost-financial', name: 'Cost & Finance', icon: TrendingDown, desc: 'Budget, cost, billing, cash flow' },
  { id: 'procurement', name: 'Procurement', icon: Truck, desc: 'Purchase orders, quotes, deliveries' },
  { id: 'compliance', name: 'Safety & Compliance', icon: ShieldCheck, desc: 'Inspections, incidents, permits' },
  { id: 'estimating-boq', name: 'Estimating & BOQ', icon: Calculator, desc: 'Quantities, takeoffs, cost codes' },
  { id: 'reports', name: 'Reports', icon: FileCheck2, desc: 'Executive summaries and exports' },
  { id: 'coordinator', name: 'Coordinator (Auto-Route)', icon: Workflow, desc: 'Automatically routes across all 5 agents' },
];

function formatTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

export const AIChatPage: React.FC = () => {
  const { orgId } = useParams<{ orgId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { error: toastErr } = useToast();
  const { canUseAgent, isFeatureAvailable, isLoading: billingLoading } = useBillingStatus();

  const paramAgent = searchParams.get('agent');
  const paramProjectId = searchParams.get('projectId') ?? '';
  const hasCoordinator = isFeatureAvailable('ai.coordinatorRouting');
  const hasSpecialist = isFeatureAvailable('ai.specialistAgents');
  const defaultAgent = hasCoordinator ? 'coordinator' : hasSpecialist ? 'cost-financial' : 'support';
  const [selectedAgent, setSelectedAgent] = useState(
    paramAgent && AGENTS.some((a) => a.id === paramAgent) ? paramAgent : defaultAgent,
  );
  const [selectedProjectId, setSelectedProjectId] = useState<string>(paramProjectId);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const activeConvRef = useRef<string | null>(null);
  activeConvRef.current = activeConversationId;
  const prevParamAgentRef = useRef<string | null>(paramAgent);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const { data: projectsData } = useListProjectsQuery({ orgId: orgId! }, { skip: !orgId });
  const projectsList = projectsData?.projects ?? [];

  useEffect(() => {
    if (paramAgent !== prevParamAgentRef.current) {
      prevParamAgentRef.current = paramAgent;
      if (paramAgent && AGENTS.some((a) => a.id === paramAgent)) {
        setSelectedAgent(paramAgent);
        setActiveConversationId(null);
      }
    } else if (!billingLoading && !paramAgent && !activeConvRef.current) {
      setSelectedAgent(hasCoordinator ? 'coordinator' : hasSpecialist ? 'cost-financial' : 'support');
    }
  }, [paramAgent, billingLoading, hasCoordinator, hasSpecialist]);

  const { data: conversations } = useListConversationsQuery({ orgId: orgId! }, { skip: !orgId });
  const [createConversation] = useCreateConversationMutation();
  const { data: messages, refetch: refetchMessages } = useListMessagesQuery(
    { orgId: orgId!, conversationId: activeConversationId! },
    { skip: !activeConversationId, pollingInterval: 3000 },
  );
  const [sendMessage] = useSendMessageMutation();

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    if (!sending || !messages || messages.length === 0) return;
    const last = messages[messages.length - 1];
    if (last?.role === 'assistant') {
      setSending(false);
    }
  }, [sending, messages]);

  useEffect(() => {
    if (sending && activeConversationId) {
      const interval = setInterval(() => refetchMessages(), 2000);
      const timeout = setTimeout(() => {
        clearInterval(interval);
        setSending(false);
      }, 60000);
      return () => {
        clearInterval(interval);
        clearTimeout(timeout);
      };
    }
  }, [sending, activeConversationId, refetchMessages]);

  const agentAllowed = canUseAgent(selectedAgent);

  const handleSend = async () => {
    if (!input.trim() || !orgId || !agentAllowed || sending) return;

    let convId = activeConvRef.current;

    if (!convId) {
      try {
        const conv = await createConversation({
          orgId,
          agent: selectedAgent,
          projectId: selectedProjectId || undefined,
          title: input.slice(0, 50),
        }).unwrap();
        convId = conv.id;
        activeConvRef.current = convId;
        setActiveConversationId(convId);
      } catch (err) {
        toastErr('Cannot start chat', toastErrorMessage(err as never));
        return;
      }
    }

    const content = input.trim();
    setSending(true);
    setInput('');

    try {
      await sendMessage({ orgId, conversationId: convId!, content }).unwrap();
    } catch (err) {
      setSending(false);
      toastErr('Message failed', toastErrorMessage(err as never));
    }
  };

  const activeAgent = AGENTS.find((a) => a.id === selectedAgent);

  const samplePrompts =
    selectedAgent === 'support'
      ? [
          'How do I invite team members and assign roles?',
          'Where do I set invoice and PO number prefixes?',
          'How do I create my first project and budget?',
          'What is included in Starter vs Professional?',
        ]
      : [
          'What is the budget variance on concrete?',
          'When is the steel delivery expected?',
          'Show open safety incidents',
          'How many BOQ items are pending?',
        ];

  return (
    <div className="flex h-full">
      {/* ── Left: conversation list ─────────────────────────────────────────── */}
      <div className="hidden w-64 shrink-0 flex-col border-r border-[var(--hairline-2)] bg-[var(--surface)] md:flex">
        <div className="flex items-center justify-between border-b border-[var(--hairline-2)] px-4 py-3">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
            Conversations
          </p>
          <button
            type="button"
            onClick={() => {
              activeConvRef.current = null;
              setActiveConversationId(null);
            }}
            className="font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--ink)] hover:underline"
          >
            + New chat
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">
          {conversations && conversations.length > 0 ? (
            conversations.map((conv) => (
              <button
                key={conv.id}
                type="button"
                onClick={() => {
                  setSelectedAgent(conv.agent);
                  setActiveConversationId(conv.id);
                }}
                className={`w-full border-b border-[var(--hairline)] px-4 py-3 text-left transition-colors hover:bg-[var(--surface-2)] ${
                  activeConversationId === conv.id ? 'bg-[var(--surface-2)]' : ''
                }`}
              >
                <p className="truncate text-sm font-medium text-[var(--ink)]">{conv.title}</p>
                <div className="mt-1 flex items-center gap-2">
                  <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-[var(--muted)]">
                    {conv.agent}
                  </span>
                  <span className="font-mono text-[9px] text-[var(--muted)]">
                    {formatTime(conv.updatedAt)}
                  </span>
                </div>
              </button>
            ))
          ) : (
            <div className="px-4 py-8 text-center">
              <p className="text-xs text-[var(--muted)]">No conversations yet</p>
            </div>
          )}
        </div>
      </div>

      {/* ── Right: chat area ─────────────────────────────────────────────────── */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-[var(--hairline-2)] px-6 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center bg-[var(--ink)]">
              {activeAgent && (
                <activeAgent.icon className="h-4 w-4 text-white" strokeWidth={1.6} />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="text-sm font-medium text-[var(--ink)] truncate">
                  {activeAgent?.name ?? 'AI Assistant'}
                </p>
                {!agentAllowed && (
                  <span className="inline-flex items-center gap-1 border border-[#fde68a] bg-[#fffbeb] px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.12em] text-[#92400e]">
                    <Lock className="h-2.5 w-2.5" strokeWidth={2} />
                    Upgrade required
                  </span>
                )}
              </div>
              <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-[var(--muted)] truncate">
                {activeAgent?.desc}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Project scope selector */}
            <select
              aria-label="Select project context"
              value={selectedProjectId}
              onChange={(e) => {
                const nextProjectId = e.target.value;
                setSelectedProjectId(nextProjectId);
                activeConvRef.current = null;
                setActiveConversationId(null);
              }}
              className="border border-[var(--hairline-2)] bg-[var(--paper)] px-3 py-1.5 text-sm text-[var(--ink)] focus:border-[var(--ink)] focus:outline-none max-w-[200px]"
            >
              <option value="">All Projects (Workspace)</option>
              {projectsList.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            {/* Agent selector */}
            <select
              aria-label="Select AI agent"
              value={selectedAgent}
              onChange={(e) => {
                const next = e.target.value;
                setSelectedAgent(next);
                setActiveConversationId(null);
                if (next === 'support') setSearchParams({ agent: 'support' });
                else setSearchParams({ agent: next });
              }}
              className="border border-[var(--hairline-2)] bg-[var(--paper)] px-3 py-1.5 text-sm text-[var(--ink)] focus:border-[var(--ink)] focus:outline-none"
            >
              {AGENTS.map((a) => {
                const allowed = canUseAgent(a.id);
                return (
                  <option key={a.id} value={a.id}>
                    {allowed ? a.name : `${a.name} (Locked)`}
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        {/* Plan Lock Gate when user selects a locked agent */}
        {!billingLoading && !agentAllowed ? (
          <div className="flex-1 overflow-y-auto flex items-center justify-center">
            <UpgradeLock
              feature={selectedAgent === 'coordinator' ? 'ai.coordinatorRouting' : 'ai.specialistAgents'}
              title={
                selectedAgent === 'coordinator'
                  ? 'Coordinator Auto-Routing requires Professional'
                  : `${activeAgent?.name ?? 'Specialist Agent'} requires a paid plan`
              }
            />
          </div>
        ) : (
          <>
            {/* Messages */}
            <div className="flex-1 overflow-y-auto px-6 py-6">
              {messages && messages.length > 0 ? (
                <div className="mx-auto max-w-3xl space-y-4">
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[80%] px-4 py-3 ${
                          msg.role === 'user'
                            ? 'border border-[var(--hairline-2)] bg-[var(--surface-2)]'
                            : 'border border-[var(--hairline-2)] bg-[var(--paper)]'
                        }`}
                      >
                        {msg.role === 'assistant' && (
                          <div className="mb-2 flex items-center gap-1.5">
                            <Sparkles className="h-3 w-3 text-[var(--muted)]" strokeWidth={1.8} />
                            <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-[var(--muted)]">
                              {activeAgent?.name ?? 'AI'}
                            </span>
                          </div>
                        )}
                        <FormattedAIMessage content={msg.content} />
                        <p className="mt-2 font-mono text-[9px] text-[var(--muted)]">
                          {formatTime(msg.createdAt)}
                        </p>
                      </div>
                    </div>
                  ))}
                  {sending && (
                    <div className="flex items-center gap-2 text-[var(--muted)]">
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.8} />
                      <span className="text-sm">AI is thinking...</span>
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>
              ) : (
                <div className="flex h-full flex-col items-center justify-center text-center">
                  <div className="flex h-12 w-12 items-center justify-center border border-[var(--hairline-2)] bg-[var(--surface-2)]">
                    <Sparkles className="h-5 w-5 text-[var(--muted)]" strokeWidth={1.6} />
                  </div>
                  <h3 className="mt-6 text-lg font-medium text-[var(--ink)]">
                    Ask {activeAgent?.name}
                  </h3>
                  <p className="mt-2 max-w-sm text-sm leading-6 text-[var(--muted)]">
                    {selectedAgent === 'support'
                      ? 'Ask how to configure your workspace, manage permissions, or choose the right plan.'
                      : 'Type a question about your project and the AI will answer using your live data.'}
                  </p>
                  <div className="mt-8 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {samplePrompts.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => setInput(q)}
                        className="border border-[var(--hairline-2)] bg-[var(--paper)] px-4 py-2.5 text-left text-sm text-[var(--muted)] transition-colors hover:border-[var(--ink)] hover:text-[var(--ink)]"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Input bar */}
            <div className="border-t border-[var(--hairline-2)] bg-[var(--paper)] px-6 py-4">
              <div className="mx-auto flex max-w-3xl items-center gap-2">
                <input
                  type="text"
                  value={input}
                  disabled={sending}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder={`Ask ${activeAgent?.name ?? 'AI'}...`}
                  className="flex-1 border border-[var(--hairline-2)] bg-[var(--surface)] px-4 py-2.5 text-sm text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--ink)] focus:outline-none disabled:opacity-50"
                />
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={!input.trim() || sending}
                  aria-label="Send message"
                  className="flex h-10 w-10 items-center justify-center bg-[var(--ink)] text-white transition-colors hover:bg-[var(--ink-2)] disabled:opacity-40"
                >
                  <Send className="h-4 w-4" strokeWidth={1.8} />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
