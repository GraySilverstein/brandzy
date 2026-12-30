import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  buildSanitizedSrcDoc,
  clampEmbedHeight,
  parseEmbedMessage,
  resolveSandboxAttribute,
  validateAndSanitizeEmbedHtml,
  validateEmbedUrl,
  type EmbedAspectRatio,
  type EmbedMode,
} from "../../lib/embeds";

export interface SafeEmbedProps {
  /** Unique identifier used to bind validated postMessage events to this frame. */
  id: string;
  /** Accessible iframe title (required for screen readers). */
  title: string;
  /** "url" for approved HTTPS third-party iframes; "html" for static sandboxed srcDoc markup. */
  mode: EmbedMode;
  /** Approved HTTPS URL (required when mode === "url"). */
  src?: string;
  /** Static HTML markup (required when mode === "html"; scripts/iframes/forms blocked). */
  html?: string;
  /** Responsive aspect ratio for URL embeds; "auto" uses height / validated postMessage resize. */
  aspectRatio?: EmbedAspectRatio;
  /** Initial height in pixels when aspectRatio === "auto". */
  initialHeight?: number;
  /** Optional custom allowlist overriding the default approved hosts. */
  allowedHosts?: readonly string[];
  /** Explicit opt-in for cross-origin third-party same-origin storage (never allowed for html/same-origin). */
  allowThirdPartySameOrigin?: boolean;
  /** Loading attribute (defaults to "lazy"). */
  loading?: "lazy" | "eager";
  /** Timeout (ms) before showing fallback UI if external URL fails to fire onLoad. */
  timeoutMs?: number;
  /** Optional caption rendered beneath the frame. */
  caption?: string;
  /** Optional extra class names on the outer wrapper. */
  className?: string;
}

const ASPECT_CLASS: Record<Exclude<EmbedAspectRatio, "auto">, string> = {
  "16/9": "aspect-video",
  "4/3": "aspect-[4/3]",
  "1/1": "aspect-square",
};

export default function SafeEmbed({
  id,
  title,
  mode,
  src,
  html,
  aspectRatio = "auto",
  initialHeight = 320,
  allowedHosts,
  allowThirdPartySameOrigin = false,
  loading = "lazy",
  timeoutMs = 12000,
  caption,
  className = "",
}: SafeEmbedProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [parentOrigin, setParentOrigin] = useState<string>("");

  useEffect(() => {
    if (typeof window !== "undefined") {
      setParentOrigin(window.location.origin);
    }
  }, []);

  const validation = useMemo(() => {
    if (mode === "url") {
      return {
        kind: "url" as const,
        result: validateEmbedUrl(src ?? "", {
          allowedHosts,
          parentOrigin: parentOrigin || undefined,
        }),
      };
    }
    return {
      kind: "html" as const,
      result: validateAndSanitizeEmbedHtml(html ?? ""),
    };
  }, [mode, src, html, allowedHosts, parentOrigin]);

  const initialStatus = !validation.result.ok
    ? "error"
    : mode === "html"
      ? "ready"
      : "loading";
  const [status, setStatus] = useState<"loading" | "ready" | "error" | "timeout">(initialStatus);
  const [errorDetail, setErrorDetail] = useState<string>(
    !validation.result.ok ? validation.result.reason : ""
  );
  const [dynamicHeight, setDynamicHeight] = useState<number>(() => clampEmbedHeight(initialHeight));

  const sandboxAttr = useMemo(() => {
    if (validation.kind === "url" && validation.result.ok) {
      return resolveSandboxAttribute({
        mode: "url",
        targetOrigin: validation.result.origin,
        parentOrigin: parentOrigin || undefined,
        allowThirdPartySameOrigin,
      });
    }
    return resolveSandboxAttribute({ mode: "html" });
  }, [validation, parentOrigin, allowThirdPartySameOrigin]);

  // Reset state strictly on primitive content/validation changes (never on parentOrigin object churn)
  const validationOk = validation.result.ok;
  const validationReason = validation.result.ok ? "" : validation.result.reason;
  useEffect(() => {
    if (!validationOk) {
      setStatus("error");
      setErrorDetail(validationReason);
      return;
    }
    setErrorDetail("");
    setDynamicHeight(clampEmbedHeight(initialHeight));
    setStatus(mode === "html" ? "ready" : "loading");
  }, [mode, src, html, validationOk, validationReason, initialHeight]);

  // Load timeout fallback for external URL embeds blocked by X-Frame-Options / frame-ancestors
  useEffect(() => {
    if (mode !== "url" || !validationOk || status !== "loading") return;
    const timer = window.setTimeout(() => {
      setStatus((prev) => (prev === "loading" ? "timeout" : prev));
    }, timeoutMs);
    return () => window.clearTimeout(timer);
  }, [mode, validationOk, status, timeoutMs]);

  // Strict origin-checked postMessage listener (URL embeds only; html srcDoc runs zero JS)
  useEffect(() => {
    if (validation.kind !== "url" || !validation.result.ok) return;
    const expectedOrigin = validation.result.origin;

    const onMessage = (event: MessageEvent) => {
      const parsed = parseEmbedMessage({
        data: event.data,
        origin: event.origin,
        expectedOrigin,
        expectedEmbedId: id,
        sourceMatches: Boolean(iframeRef.current && event.source === iframeRef.current.contentWindow),
      });
      if (!parsed) return;

      if (parsed.type === "resize" && parsed.height) {
        setDynamicHeight(parsed.height);
      } else if (parsed.type === "ready") {
        setStatus("ready");
      } else if (parsed.type === "error") {
        setStatus("error");
        setErrorDetail(parsed.message ?? "Embedded content reported an error.");
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [validation, id]);

  const srcDocValue = useMemo(() => {
    if (validation.kind !== "html" || !validation.result.ok) return "";
    return buildSanitizedSrcDoc(validation.result.sanitizedHtml);
  }, [validation]);

  const useAspectBox = validation.kind === "url" && aspectRatio !== "auto";

  return (
    <figure className={`w-full ${className}`.trim()}>
      <div className="bz-glow-panel relative overflow-hidden rounded-2xl border border-white/12 bg-[#050505]">
        {/* Header status bar */}
        <div className="flex items-center justify-between gap-3 border-b border-white/8 bg-black/80 px-4 py-2.5 text-[11px]">
          <span className="truncate font-heading font-medium text-white/75">{title}</span>
          <span className="flex-shrink-0 rounded-full border border-white/12 bg-white/[0.03] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-white/55">
            {mode === "html" ? 'sandbox=""' : "HTTPS Sandbox"}
          </span>
        </div>

        {/* Rejected / invalid embed — never mounts an iframe */}
        {!validation.result.ok ? (
          <div
            role="alert"
            className="flex min-h-[180px] flex-col items-start justify-center gap-2 bg-[#080808] p-6"
          >
            <p className="font-heading text-xs font-semibold uppercase tracking-[0.16em] text-[#D5D0C8]">
              Embed Blocked · {validation.result.code}
            </p>
            <p className="max-w-[58ch] text-sm leading-relaxed text-white/70">
              {validation.result.reason}
            </p>
            <p className="text-xs text-white/45">
              No iframe was mounted. Verify the source URL or remove disallowed HTML constructs.
            </p>
          </div>
        ) : (
          <div
            className={`relative w-full bg-black ${useAspectBox ? ASPECT_CLASS[aspectRatio] : ""}`}
            style={!useAspectBox ? { height: `${dynamicHeight}px` } : undefined}
          >
            {/* Loading overlay */}
            {status === "loading" && (
              <div
                role="status"
                aria-live="polite"
                className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[#050505]"
              >
                <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/15 border-t-[#D5D0C8]" />
                <span className="text-xs text-white/50">Loading sandboxed embed…</span>
              </div>
            )}

            {/* Timeout / blocked by remote frame-ancestors fallback */}
            {(status === "timeout" || status === "error") && (
              <div
                role="alert"
                className="absolute inset-0 z-20 flex flex-col items-start justify-center gap-3 bg-[#080808] p-6"
              >
                <p className="font-heading text-xs font-semibold uppercase tracking-[0.16em] text-[#D5D0C8]">
                  {status === "timeout" ? "Embed did not respond" : "Embed error"}
                </p>
                <p className="max-w-[56ch] text-sm leading-relaxed text-white/70">
                  {status === "timeout"
                    ? "The external site may block embedding via X-Frame-Options or Content-Security-Policy frame-ancestors, or the request timed out."
                    : errorDetail || "Unable to render the embedded content."}
                </p>
                {validation.kind === "url" && validation.result.ok && (
                  <a
                    href={validation.result.normalizedUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="brandzy-btn-secondary h-9 px-4 text-xs"
                  >
                    Open in new tab ↗
                  </a>
                )}
              </div>
            )}

            <iframe
              ref={iframeRef}
              title={title}
              sandbox={sandboxAttr}
              referrerPolicy="no-referrer"
              loading={loading}
              {...(validation.kind === "url" && validation.result.ok
                ? { src: validation.result.normalizedUrl }
                : { srcDoc: srcDocValue })}
              onLoad={() => {
                setStatus((prev) => (prev === "error" ? "error" : "ready"));
              }}
              onError={() => {
                setStatus("error");
                setErrorDetail("The browser failed to load the embedded frame.");
              }}
              className={`h-full w-full border-0 bg-black transition-opacity duration-300 ${
                status === "ready" ? "opacity-100" : "opacity-0"
              }`}
              allow="fullscreen; picture-in-picture"
            />
          </div>
        )}
      </div>
      {caption && (
        <figcaption className="mt-2.5 text-xs leading-relaxed text-white/48">{caption}</figcaption>
      )}
    </figure>
  );
}
