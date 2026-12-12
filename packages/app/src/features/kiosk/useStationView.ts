"use client";
import { useEffect, useRef, useState } from "react";
import { apiRoot } from "../../lib/base";
import type { StationView } from "./model";

interface Feed {
  view: StationView | null;
  message: string;
  reload: boolean;
}

const loading: Feed = { view: null, message: "Connecting…", reload: false };
const offline = "Connection lost. Reconnecting…";

/** One request at a time. Revalidate on wake and after a handoff, never queue a tap. */
export function useStationView(id: string) {
  const [feed, setFeed] = useState(loading);
  const refresh = useRef(() => {});
  const fresh = useRef({ version: "", until: 0 });
  useEffect(() => {
    let generation: number | undefined;
    let session: string | undefined;
    let current: StationView | null = null;
    let etag: string | null = null;
    let request: AbortController | undefined;
    let timer: number | undefined;
    let failures = 0;

    const stop = () => {
      window.clearTimeout(timer);
      request?.abort();
      request = undefined;
      fresh.current = { version: "", until: 0 };
    };
    const clear = (message: string) => {
      fresh.current = { version: "", until: 0 };
      current = null;
      etag = null;
      setFeed({ view: null, message, reload: false });
    };
    const poll = async () => {
      if (document.hidden) return;
      const controller = new AbortController();
      request = controller;
      const timeout = window.setTimeout(() => controller.abort(), 5000);
      let delay = 2000;
      try {
        const res = await fetch(`${apiRoot()}/stations/${id}`, {
          cache: "no-store",
          redirect: "error",
          signal: controller.signal,
          headers: etag ? { "If-None-Match": etag } : {},
        });
        if (request !== controller) return;
        if (res.status === 423) {
          clear("Station paused. Waiting for an administrator to resume it.");
          delay = 3000;
        } else if (res.status === 401 || res.status === 403) {
          session = "";
          clear("Sign in with printer access to use this station.");
          delay = 10000;
        } else if (res.status === 409) {
          clear("Board or printer unavailable. Reassign this station in Stations.");
          delay = 5000;
        } else if (res.status === 404) {
          clear("Station unavailable. Check the link or contact an administrator.");
          delay = 15000;
        } else {
          if (res.status === 200) {
            const next: StationView = await res.json();
            if (request !== controller) return;
            if (!next.version || !next.session || !next.artwork || !next.station.enabled || encodeURIComponent(next.station.id) !== id ||
                next.board.id !== next.station.boardId || !Array.isArray(next.board.tiles) ||
                !Array.isArray(next.library.labels) || !Array.isArray(next.library.templates)) {
              throw new Error("Invalid station");
            }
            // Font faces and device grants live for the document. Never use
            // them under another operator or after the server changes fonts.
            session ??= next.session;
            if (session !== next.session) {
              current = null;
              etag = null;
              fresh.current = { version: "", until: 0 };
              setFeed({ view: null, message: "", reload: true });
              return;
            }
            etag = res.headers.get("etag");
            if (current?.version !== next.version || current?.offer?.id !== next.offer?.id) current = next;
          } else if (res.status !== 304 || !current || !etag) {
            throw new Error("Station unavailable");
          }
          generation ??= current.station.refresh;
          const reload = generation !== current.station.refresh;
          fresh.current = { version: current.version, until: Date.now() + 7500 };
          const view = current;
          setFeed((prev) => prev.view === view && !prev.message ? prev : { view, message: "", reload });
          failures = 0;
        }
      } catch {
        if (request !== controller) return;
        clear(offline);
        delay = Math.min(15000, 1000 * 2 ** failures++);
      } finally {
        window.clearTimeout(timeout);
        if (request === controller) timer = window.setTimeout(poll, delay);
      }
    };
    const hide = () => {
      stop();
      clear(loading.message);
    };
    const restart = () => {
      if (document.hidden) return hide();
      stop();
      setFeed((prev) => ({ ...prev, message: loading.message }));
      void poll();
    };
    const disconnect = () => {
      stop();
      clear(offline);
      timer = window.setTimeout(poll, 1000);
    };
    refresh.current = restart;
    restart();
    document.addEventListener("visibilitychange", restart);
    window.addEventListener("pageshow", restart);
    window.addEventListener("pagehide", hide);
    window.addEventListener("online", restart);
    window.addEventListener("offline", disconnect);
    return () => {
      stop();
      refresh.current = () => {};
      document.removeEventListener("visibilitychange", restart);
      window.removeEventListener("pageshow", restart);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("online", restart);
      window.removeEventListener("offline", disconnect);
    };
  }, [id]);
  return {
    ...feed,
    refresh: () => refresh.current(),
    valid: (view: StationView) => !document.hidden && fresh.current.version === view.version && Date.now() < fresh.current.until,
  };
}
