import { useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2, MessageSquareText, Send, Sparkles, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { api, type ChatMessage } from "@/lib/wattwatch/api";
import { RANGE_LABEL } from "@/lib/wattwatch/selectors";
import { useWW } from "@/lib/wattwatch/store";

interface UiMessage extends ChatMessage {
  id: string;
  provider?: string;
  latencyMs?: number;
  followUps?: string[];
}

const STARTERS = [
  "Which building used the most energy?",
  "Summarize the critical and high alerts.",
  "What time of day does demand peak?",
  "How much extra energy and cost came from anomalies?",
  "Which inspections are still open or in progress?",
  "What is the projected 30-day bill and carbon footprint?",
];

/** Renders simple **bold** spans safely without dangerouslySetInnerHTML. */
function RichLine({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((part, idx) =>
        part.startsWith("**") && part.endsWith("**") ? (
          <strong key={idx} className="font-semibold text-foreground">
            {part.slice(2, -2)}
          </strong>
        ) : (
          <span key={idx}>{part}</span>
        ),
      )}
    </>
  );
}

function MessageText({ content }: { content: string }) {
  const lines = content.split("\n");
  return (
    <div className="space-y-1.5 text-sm leading-relaxed">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return null;
        if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
          return (
            <p key={idx} className="flex gap-2 pl-1">
              <span className="mt-2 size-1 shrink-0 rounded-full bg-current opacity-60" />
              <span>
                <RichLine text={trimmed.slice(2)} />
              </span>
            </p>
          );
        }
        return (
          <p key={idx}>
            <RichLine text={trimmed} />
          </p>
        );
      })}
    </div>
  );
}

export function ChatDrawer() {
  const { state, backendMode } = useWW();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const seqRef = useRef(0);

  const scopeLabel = `${state.building === "all" ? "All buildings" : state.building} · ${RANGE_LABEL[state.range]}`;

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, busy, open]);

  const send = async (text: string) => {
    const clean = text.trim();
    if (!clean || busy) return;
    if (backendMode !== "api") {
      setError("Live chat requires the Flask API to be running.");
      return;
    }
    setError("");
    setDraft("");
    const userMsg: UiMessage = { id: `m-${seqRef.current++}`, role: "user", content: clean };
    const history: ChatMessage[] = messages.slice(-6).map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, userMsg]);
    setBusy(true);
    try {
      const res = await api.chat({
        message: clean,
        history,
        building: state.building,
        range: state.range,
      });
      const botMsg: UiMessage = {
        id: `m-${seqRef.current++}`,
        role: "assistant",
        content: res.reply,
        provider: res.provider,
        latencyMs: res.latencyMs,
        ...(res.suggestedFollowUps ? { followUps: res.suggestedFollowUps } : {}),
      };
      setMessages((prev) => [...prev, botMsg]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not get a response from the chatbot.");
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send(draft);
  };

  const lastFollowUps = [...messages].reverse().find((m) => m.role === "assistant" && m.followUps?.length)?.followUps;

  return (
    <>
      <Button
        onClick={() => setOpen(true)}
        size="lg"
        aria-label="Open Ask WattWatch chatbot"
        className="fixed right-5 bottom-5 z-30 h-12 rounded-full px-5 shadow-lg"
      >
        <MessageSquareText className="size-4" />
        <span className="hidden sm:inline">Ask WattWatch</span>
      </Button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="border-b px-5 py-4 text-left">
            <div className="flex items-center justify-between gap-2 pr-6">
              <SheetTitle className="flex items-center gap-2 text-base">
                <Sparkles className="size-4 text-primary" />
                Ask WattWatch
              </SheetTitle>
              {messages.length > 0 ? (
                <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setMessages([])}>
                  <Trash2 className="size-3.5" /> Clear
                </Button>
              ) : null}
            </div>
            <SheetDescription className="flex flex-wrap items-center gap-2 text-xs">
              <span>Ask questions about your active CSV data</span>
              <Badge variant="outline" className="font-normal">
                {scopeLabel}
              </Badge>
            </SheetDescription>
          </SheetHeader>

          <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {messages.length === 0 ? (
              <div className="space-y-4">
                <div className="rounded-xl border bg-muted/35 p-4 text-xs leading-relaxed text-muted-foreground">
                  Answers are computed from your live <strong>{state.validation.fileName}</strong> dataset (alerts, buildings, peaks, bills, carbon, and inspections) using Cloudflare Workers AI — with rule-based fallback if offline or rate-limited.
                </div>
                <div className="space-y-2">
                  <p className="text-xs font-medium text-muted-foreground">Try asking:</p>
                  <div className="flex flex-wrap gap-2">
                    {STARTERS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        disabled={backendMode !== "api"}
                        onClick={() => void send(q)}
                        className="rounded-full border bg-card px-3 py-1.5 text-left text-xs text-foreground transition-colors hover:border-primary/50 hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div key={msg.id} className={cn("flex flex-col", msg.role === "user" ? "items-end" : "items-start")}>
                  <div
                    className={cn(
                      "max-w-[90%] rounded-2xl px-3.5 py-2.5",
                      msg.role === "user"
                        ? "rounded-br-sm bg-primary text-primary-foreground"
                        : "rounded-bl-sm border bg-card text-foreground shadow-xs",
                    )}
                  >
                    {msg.role === "user" ? (
                      <p className="text-sm leading-relaxed">{msg.content}</p>
                    ) : (
                      <MessageText content={msg.content} />
                    )}
                  </div>
                  {msg.role === "assistant" && msg.provider ? (
                    <div className="mt-1 flex items-center gap-1.5 px-1 text-[10px] text-muted-foreground">
                      <span>
                        {msg.provider === "cloudflare-workers-ai"
                          ? "Cloudflare Workers AI · Llama 3.1 8B"
                          : "Rule-based fallback"}
                      </span>
                      {msg.latencyMs && msg.latencyMs > 0 ? <span>· {msg.latencyMs} ms</span> : null}
                    </div>
                  ) : null}
                </div>
              ))
            )}

            {busy ? (
              <div className="flex items-center gap-2 rounded-2xl rounded-bl-sm border bg-card px-3.5 py-2.5 text-xs text-muted-foreground w-fit">
                <Loader2 className="size-3.5 animate-spin text-primary" />
                Analysing your CSV data…
              </div>
            ) : null}

            {!busy && lastFollowUps && messages.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {lastFollowUps.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void send(q)}
                    className="rounded-full border bg-muted/40 px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
                  >
                    {q}
                  </button>
                ))}
              </div>
            ) : null}

            {error ? (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {error}
              </p>
            ) : null}
          </div>

          <form onSubmit={onSubmit} className="border-t bg-card p-3">
            {backendMode !== "api" ? (
              <p className="mb-2 text-[11px] text-sev-medium">
                API offline — start Flask (`./start.sh`) to enable live CSV chat.
              </p>
            ) : null}
            <div className="flex gap-2">
              <Input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                maxLength={600}
                disabled={busy || backendMode !== "api"}
                placeholder="Ask about energy, alerts, WW-001, a date…"
                aria-label="Chat message"
                className="text-sm"
              />
              <Button type="submit" size="icon" disabled={busy || !draft.trim() || backendMode !== "api"} aria-label="Send message">
                <Send className="size-4" />
              </Button>
            </div>
          </form>
        </SheetContent>
      </Sheet>
    </>
  );
}
