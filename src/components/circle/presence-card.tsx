"use client";

import { useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Heart, MapPin } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { updateCirclePresence, type CircleCoordinates } from "@/lib/circle/presence-actions";
import type { CirclePresence } from "@/lib/circle/presence";

type Intent = "wellbeing" | "location" | "stop";
type Feedback = Intent | "generic" | "denied" | "unavailable" | "timeout";

export function PresenceCard({ circleId, viewerId, entries, serverTime }: {
  circleId: string;
  viewerId: string;
  entries: CirclePresence[];
  serverTime: number;
}) {
  const t = useTranslations("circlePresence");
  const format = useFormatter();
  const [pending, setPending] = useState<Intent | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [clock, setClock] = useState(serverTime);
  const now = Math.max(serverTime, clock);
  const visible = entries.filter((row) => Date.parse(row.expires_at) > now);
  const nextExpiry = Math.min(...visible.map((row) => Date.parse(row.expires_at)));
  const sharing = visible.some((row) => row.user_id === viewerId && row.kind === "location");

  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = window.setTimeout(
      () => setClock(Math.max(Date.now(), nextExpiry)),
      Math.max(0, nextExpiry - Date.now())
    );
    return () => window.clearTimeout(timer);
  }, [nextExpiry]);

  async function save(intent: Intent, position?: CircleCoordinates) {
    setPending(intent);
    setFeedback(null);
    try {
      setFeedback(await updateCirclePresence(circleId, intent, position) ? intent : "generic");
    } catch {
      setFeedback("generic");
    } finally {
      setPending(null);
    }
  }

  function locate() {
    setFeedback(null);
    if (!navigator.geolocation) {
      setFeedback("unavailable");
      return;
    }
    setPending("location");
    navigator.geolocation.getCurrentPosition(
      ({ coords: { latitude, longitude, accuracy } }) => {
        void save("location", { latitude, longitude, accuracy });
      },
      ({ code }) => {
        setFeedback(code === 1 ? "denied" : code === 3 ? "timeout" : "unavailable");
        setPending(null);
      },
      { maximumAge: 0, timeout: 20_000, enableHighAccuracy: false }
    );
  }

  const locationError = feedback === "denied" || feedback === "unavailable" || feedback === "timeout";
  const isError = feedback === "generic" || locationError;

  return (
    <Card>
      <CardTitle>{t("title")}</CardTitle>
      <p className="mt-2 text-sm text-ink-secondary">{t("privacy")}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2" aria-busy={pending !== null}>
        <Button type="button" disabled={pending !== null} onClick={() => void save("wellbeing")}>
          <Heart size={18} aria-hidden />{t(pending === "wellbeing" ? "sending" : "wellbeingButton")}
        </Button>
        <Button type="button" variant="secondary" disabled={pending !== null} onClick={locate}>
          <MapPin size={18} aria-hidden />{t(pending === "location" ? "locating" : "locationButton")}
        </Button>
      </div>
      {sharing && (
        <Button type="button" variant="ghost" className="mt-2 w-auto" disabled={pending !== null}
          onClick={() => void save("stop")}>
          {t("stopButton")}
        </Button>
      )}
      {feedback && (
        <p className={`mt-2 text-sm ${isError ? "text-danger" : "text-ink"}`} role={isError ? "alert" : "status"}>
          {t(feedback)}
        </p>
      )}
      {locationError && <p className="mt-2 text-sm text-ink-secondary">{t("manualFallback")}</p>}
      {visible.length > 0 && (
        <ul className="mt-3 divide-y divide-line border-t border-line">
          {visible.map((row) => (
            <li key={`${row.user_id}-${row.kind}`} className="py-2">
              <p className="break-words font-semibold">
                {t(row.kind === "wellbeing" ? "reportedWellbeing" : "reportedLocation", {
                  name: row.name ?? t("member")
                })}
              </p>
              <p className="text-sm text-ink-secondary">
                {format.dateTime(new Date(row.shared_at), { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Madrid" })}
                {row.accuracy !== null && <> · {t("accuracy", { meters: Math.ceil(row.accuracy) })}</>}
              </p>
              {row.latitude !== null && row.longitude !== null && (
                <a className="inline-flex min-h-touch items-center font-semibold text-primary-dark underline"
                  href={`https://www.google.com/maps/search/?api=1&query=${row.latitude}%2C${row.longitude}`}
                  target="_blank" rel="noopener noreferrer">
                  {t("map")}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
