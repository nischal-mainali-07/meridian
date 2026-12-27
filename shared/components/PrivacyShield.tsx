"use client";

import { useEffect, useRef, useState } from "react";
import { ShieldAlert } from "lucide-react";

interface PrivacyShieldProps {
  enabled: boolean;
  ownerHandle: string;
  children: React.ReactNode;
}

/**
 * Browser-level privacy & anti-copy deterrent layer.
 * Blocks right-click, drag-saving, copy/cut/print shortcuts, and blurs content
 * when the tab loses focus or a common screenshot shortcut is detected, while
 * allowing embedded players (such as Spotify track iframes) to receive clicks.
 */
export function PrivacyShield({
  enabled,
  ownerHandle,
  children,
}: PrivacyShieldProps) {
  const [obscured, setObscured] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const obscureTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const clearTimers = () => {
      if (noticeTimerRef.current) {
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
      if (obscureTimerRef.current) {
        window.clearTimeout(obscureTimerRef.current);
        obscureTimerRef.current = null;
      }
    };

    if (!enabled) {
      clearTimers();
      setObscured(false);
      setNotice(null);
      return;
    }

    const flashNotice = (msg: string) => {
      setNotice(msg);
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = window.setTimeout(() => setNotice(null), 2600);
    };

    const handleContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea")) return;
      e.preventDefault();
      flashNotice(`Content is protected by ${ownerHandle}.`);
    };

    const handleDragStart = (e: DragEvent) => {
      e.preventDefault();
    };

    const handleCopyOrCut = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea")) return;
      e.preventDefault();
      flashNotice("Copying text or links is disabled on this protected board.");
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(target?.closest("input, textarea"));

      const isPrintScreen = e.key === "PrintScreen";
      const isPrint = (e.ctrlKey || e.metaKey) && key === "p";
      const isSave = (e.ctrlKey || e.metaKey) && key === "s";
      const isCopy = (e.ctrlKey || e.metaKey) && key === "c" && !inEditable;
      const isScreenshotCombo =
        (e.metaKey && e.shiftKey && ["3", "4", "5"].includes(key)) ||
        (e.ctrlKey && e.shiftKey && key === "s");

      if (isPrintScreen || isScreenshotCombo) {
        e.preventDefault();
        navigator.clipboard?.writeText("").catch(() => {});
        setObscured(true);
        flashNotice("Screenshot shortcut detected — screen hidden briefly.");
        if (obscureTimerRef.current) window.clearTimeout(obscureTimerRef.current);
        obscureTimerRef.current = window.setTimeout(() => setObscured(false), 2200);
      } else if (isPrint || isSave || isCopy) {
        e.preventDefault();
        flashNotice("Saving, printing, and copying are disabled here.");
      }
    };

    const handleBlur = () => {
      window.setTimeout(() => {
        if (document.activeElement?.tagName === "IFRAME") return;
        setObscured(true);
      }, 0);
    };
    const handleFocus = () => setObscured(false);
    const handleVisibility = () => {
      setObscured(document.visibilityState !== "visible");
    };

    document.addEventListener("contextmenu", handleContextMenu);
    document.addEventListener("dragstart", handleDragStart);
    document.addEventListener("copy", handleCopyOrCut);
    document.addEventListener("cut", handleCopyOrCut);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("blur", handleBlur);
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      clearTimers();
      document.removeEventListener("contextmenu", handleContextMenu);
      document.removeEventListener("dragstart", handleDragStart);
      document.removeEventListener("copy", handleCopyOrCut);
      document.removeEventListener("cut", handleCopyOrCut);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [enabled, ownerHandle]);

  return (
    <div className={enabled ? "protected-media relative" : "relative"}>
      <div
        className={
          enabled && obscured
            ? "pointer-events-none select-none blur-2xl brightness-50 transition duration-200"
            : "transition duration-200"
        }
      >
        {children}
      </div>

      {enabled && obscured && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/70 p-6 text-center backdrop-blur-md">
          <ShieldAlert className="mb-3 h-10 w-10 text-[var(--accent)]" />
          <p className="font-serif text-2xl text-white">Protected View</p>
          <p className="mt-2 max-w-md text-sm text-neutral-300">
            This vision board is blurred while the window is unfocused or a
            capture shortcut is pressed. Return to the tab to keep viewing.
          </p>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/15 bg-[#121318]/95 px-4 py-2 font-mono text-xs text-neutral-100 shadow-xl"
        >
          <ShieldAlert className="h-3.5 w-3.5 text-[var(--accent)]" />
          {notice}
        </div>
      )}
    </div>
  );
}
