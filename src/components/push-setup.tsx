"use client";

import { useEffect, useState } from "react";
import { removePushSubscriptionAction, savePushSubscriptionAction } from "@/app/actions";

type State = "checking" | "unsupported" | "ios-install" | "denied" | "off" | "on" | "working" | "error";

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function isIos() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
}

export function PushSetup({ vapidKey }: { vapidKey: string | null }) {
  const [state, setState] = useState<State>("checking");
  const [message, setMessage] = useState("");

  useEffect(() => {
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        setState(isIos() && !isStandalone() ? "ios-install" : "unsupported");
        return;
      }
      if (Notification.permission === "denied") {
        setState("denied");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js");
      const sub = await reg.pushManager.getSubscription();
      setState(sub ? "on" : "off");
    })().catch(() => setState("error"));
  }, []);

  async function turnOn() {
    if (!vapidKey) return;
    setState("working");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(vapidKey) }));
      const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      const res = await savePushSubscriptionAction(json, navigator.userAgent);
      setState(res.ok ? "on" : "error");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
      setState("error");
    }
  }

  async function turnOff() {
    setState("working");
    const reg = await navigator.serviceWorker.getRegistration("/sw.js");
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await removePushSubscriptionAction(sub.endpoint);
      await sub.unsubscribe();
    }
    setState("off");
  }

  if (!vapidKey) {
    return <p className="muted">Push notifications aren&apos;t set up on the server yet (VAPID keys missing; see README).</p>;
  }
  switch (state) {
    case "checking":
    case "working":
      return <p className="muted">One moment…</p>;
    case "ios-install":
      return (
        <p className="text-sm text-stone-700">
          On iPhone, first add this app to your Home Screen: tap <b>Share</b>, then <b>Add to Home Screen</b>. Open it from the Home Screen and come back here to turn on notifications.
        </p>
      );
    case "unsupported":
      return <p className="muted">This browser can&apos;t show notifications. Try Chrome on Android, or the Home Screen app on iPhone.</p>;
    case "denied":
      return <p className="text-sm text-amber-800">Notifications are blocked for this site. Allow them in your browser or phone settings, then reload this page.</p>;
    case "on":
      return (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-semibold text-brand-700">✓ This phone gets reminders</p>
          <button type="button" onClick={turnOff} className="text-xs text-stone-500 underline">Turn off on this phone</button>
        </div>
      );
    case "error":
      return (
        <div>
          <p className="text-sm text-red-700">Couldn&apos;t turn on notifications.{message ? ` (${message})` : ""}</p>
          <button type="button" onClick={turnOn} className="btn-ghost mt-2 w-full">Try again</button>
        </div>
      );
    default:
      return <button type="button" onClick={turnOn} className="btn w-full">Turn on push notifications</button>;
  }
}
